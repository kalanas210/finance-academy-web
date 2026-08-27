import { after, NextResponse } from "next/server";

import type {
  CheckoutErrorResponse,
  CheckoutState,
  CheckoutStatusResponse,
} from "@/lib/booking/api-types";
import { providerFor, toCheckoutProvider } from "@/lib/booking/checkout";
import { fulfilPayment } from "@/lib/booking/fulfil";
import { holdByReference } from "@/lib/booking/holds";
import { isBookingReference } from "@/lib/booking/reference";
import { audit } from "@/lib/audit";
import { sendBookingNotifications } from "@/lib/email";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * POST /api/checkout/[reference]/simulate
 *
 * Confirms a checkout that has no provider behind it. Two cases reach here and
 * they are told apart by the hold's own frozen provider:
 *
 *   simulated  no payment keys are configured for this region, so the flow is
 *              running in the labelled keyless mode the brief asks every
 *              integration to degrade into
 *   manual     the teacher priced this gig at zero for the booking's region,
 *              so there is genuinely nothing to charge
 *
 * Both go through `fulfilPayment`, which is the same function the Stripe
 * webhook and the PayHere notify handler call. Identical transaction, identical
 * rows, identical emails. That is the whole reason this endpoint exists rather
 * than a second write path: a demo that writes different rows from production
 * is a demo of something else.
 *
 * The guard that matters is the refusal below. If a real provider IS configured
 * for the hold's region, this endpoint says no. Without that check it would be
 * a URL that conjures a paid booking out of nothing, callable by any signed-in
 * student who could guess a reference.
 */

const NO_STORE = { "Cache-Control": "no-store" } as const;

function refuse(body: CheckoutErrorResponse, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** Says nothing about whether the reference exists. */
function notFound() {
  return new NextResponse(null, { status: 404, headers: NO_STORE });
}

function messageFor(state: CheckoutState): string {
  switch (state) {
    case "confirmed":
      return "Your lesson is booked. The full details and your receipt are on your bookings page.";
    case "pending":
      return "We are finishing your booking. This page updates on its own.";
    case "expired":
      return "This checkout ran out of time, so the slot has been let go. Please pick another time.";
    case "taken":
      return "Someone else took that time while this checkout was open. Please pick another one.";
    case "failed":
      return "We could not complete this booking. Nothing has been charged. Please pick a time again.";
  }
}

export async function POST(
  _request: Request,
  ctx: RouteContext<"/api/checkout/[reference]/simulate">,
) {
  const { reference } = await ctx.params;
  if (!isBookingReference(reference)) return notFound();

  const user = await getCurrentUser();
  if (!user) {
    return refuse(
      { error: "not_signed_in", message: "Please sign in to finish this booking." },
      401,
    );
  }

  const hold = await holdByReference(reference);

  /* Deliberately the student and nobody else, admins included. Confirming a
     booking on somebody's behalf is not a read, and there is no case for it
     here: an admin who needs to create a booking has the database. */
  if (!hold || hold.studentId !== user.id) return notFound();

  const provider = toCheckoutProvider(hold.provider);

  if (provider !== "simulated" && provider !== "manual") {
    return refuse(
      {
        error: "bad_request",
        message: "This checkout is a real payment, so it has to be paid for in the usual way.",
      },
      400,
    );
  }

  /*
   * The refusal that keeps this endpoint honest.
   *
   * `providerFor` reads the current configuration. If it now names a real
   * provider for this hold's region and amount, then keys have been added
   * since the hold was taken, and confirming would skip a live charge. A free
   * lesson (amount 0) always answers `manual`, so the same comparison lets the
   * genuinely free case through and stops everything else.
   */
  if (providerFor(hold.region, hold.amountMinor) !== provider) {
    return refuse(
      {
        error: "provider_unavailable",
        message:
          "Payments are live now, so this checkout needs to be paid for properly. Please start again and you will be taken to the payment step.",
      },
      400,
    );
  }

  const paidAt = new Date();

  /* Deterministic so a double click is idempotent: the second call conflicts
     on (provider, provider_payment_id) and comes back already_fulfilled. */
  const providerPaymentId =
    provider === "manual" ? `FREE-${reference}` : `SIM-${reference}`;

  const result = await fulfilPayment({
    provider,
    providerPaymentId,
    reference,
    /* From the hold, never from the request. There is no amount in the body of
       this call precisely so there is nothing for a browser to change. */
    amountMinor: hold.amountMinor,
    currency: hold.currency,
    paidAt,
    rawPayload: {
      source: "checkout/simulate",
      provider,
      reference,
      amountMinor: hold.amountMinor,
      currency: hold.currency,
      region: hold.region,
      confirmedBy: user.id,
      confirmedAt: paidAt.toISOString(),
    },
  });

  let state: CheckoutState;
  let bookingId: string | null = null;

  if (result.status === "created") {
    state = "confirmed";
    bookingId = result.bookingId;

    /* Scheduled rather than awaited, so the reader is not left watching a
       spinner while Resend is slow. `sendBookingNotifications` never throws
       and returns skipped:true when no API key is set. */
    const notify = result.notify;
    after(() => sendBookingNotifications({ kind: "created", booking: notify }));

    await audit({
      actorId: user.id,
      action: "payment.fulfilled",
      entityType: "booking",
      entityId: result.bookingId,
      detail: { reference, provider, amountMinor: hold.amountMinor, currency: hold.currency },
    });
  } else if (result.status === "already_fulfilled") {
    bookingId = result.bookingId;
    state = result.bookingId ? "confirmed" : "pending";
  } else {
    state = result.reason === "slot_taken" ? "taken" : "failed";

    /* A rejection is terminal: retrying cannot make a taken slot free or a
       mismatched amount match. It is written down and shouted about rather
       than silently dropped, because on the real provider paths the money has
       already moved by this point. */
    console.error(
      `[checkout] simulated fulfilment rejected for ${reference}: ${result.reason}`,
    );
    await audit({
      actorId: user.id,
      action: "payment.rejected",
      entityType: "booking_hold",
      entityId: hold.id,
      detail: { reference, provider, reason: result.reason },
    });
  }

  const body: CheckoutStatusResponse = {
    reference,
    state,
    provider,
    bookingId,
    bookingHref: bookingId ? `/account/bookings/${reference}` : null,
    startsAt: hold.startsAt.toISOString(),
    endsAt: hold.endsAt.toISOString(),
    timezone: hold.timezone,
    expiresAt: hold.expiresAt.toISOString(),
    message: messageFor(state),
  };

  /* 200 for every fulfilment outcome, including a rejection, so the caller has
     one shape to read and one code path. `state` carries the answer; a
     rejection here is a final result the reader has to see, not a transport
     error to retry. */
  return NextResponse.json(body, { headers: NO_STORE });
}
