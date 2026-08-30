import { after, NextResponse } from "next/server";

import type {
  CheckoutErrorResponse,
  CheckoutState,
  CheckoutStatusResponse,
} from "@/lib/booking/api-types";
import { providerFor, toCheckoutProvider } from "@/lib/booking/checkout";
import { fulfilPayment } from "@/lib/booking/fulfil";
import { fulfilOfferPayment, offerHoldsFor } from "@/lib/booking/offer-fulfil";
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

/**
 * `sessions` is how many lessons this confirmation covers.
 *
 * One for an ordinary checkout, and the plan's length when a custom offer is
 * being confirmed. Only the confirmed sentence changes: the other four are about
 * a checkout rather than about what was in it, and they read correctly either
 * way. Telling a student who has just bought six lessons that "your lesson is
 * booked" would read like five of them had gone missing.
 */
function messageFor(state: CheckoutState, sessions = 1): string {
  switch (state) {
    case "confirmed":
      return sessions > 1
        ? `All ${sessions} lessons are booked. The full details and your receipt are on your bookings page.`
        : "Your lesson is booked. The full details and your receipt are on your bookings page.";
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
   * A custom plan is one confirmation and several lessons.
   *
   * The amount is the PLAN'S OWN TOTAL, not this hold's share and not the sum of
   * the sessions that happen to be left. `fulfilOfferPayment` checks the captured
   * figure against `offers.total_minor` before it creates anything, exactly as it
   * does for a real charge, so passing the lead session's share would reject the
   * whole plan for `amount_mismatch` on the one path where no money moved at all,
   * and summing the surviving holds would do the same the moment one of them had
   * been taken over. This figure is what a real provider would have been asked to
   * charge, so the simulated path and a live capture behave identically.
   *
   * It still comes from our own rows and never from the request: there is no
   * amount in the body of this call, precisely so there is nothing for a browser
   * to change.
   */
  const plan = await offerHoldsFor(reference);
  const amountMinor = plan ? plan.totalMinor : hold.amountMinor;

  /*
   * The refusal that keeps this endpoint honest.
   *
   * `providerFor` reads the current configuration. If it now names a real
   * provider for this hold's region and amount, then keys have been added
   * since the hold was taken, and confirming would skip a live charge. A free
   * lesson (amount 0) always answers `manual`, so the same comparison lets the
   * genuinely free case through and stops everything else.
   *
   * Asked about the whole plan rather than this session's share, because the
   * plan is what a provider would have been asked to charge. The two only
   * differ for a plan priced at zero, where every share is zero as well, so
   * today they agree; asking the question about the figure that would actually
   * have been charged keeps them agreeing if the thresholds ever move.
   */
  if (providerFor(hold.region, amountMinor) !== provider) {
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
     on (provider, provider_payment_id) and comes back already_fulfilled. For a
     plan, `fulfilOfferPayment` derives one id per session from this. */
  const providerPaymentId =
    provider === "manual" ? `FREE-${reference}` : `SIM-${reference}`;

  const fulfilInput = {
    provider,
    providerPaymentId,
    reference,
    amountMinor,
    currency: hold.currency,
    paidAt,
    rawPayload: {
      source: "checkout/simulate",
      provider,
      reference,
      amountMinor,
      currency: hold.currency,
      region: hold.region,
      ...(plan ? { offerId: plan.offerId, sessions: plan.holds.length } : {}),
      confirmedBy: user.id,
      confirmedAt: paidAt.toISOString(),
    },
  } as const;

  let state: CheckoutState;
  let bookingId: string | null = null;

  if (plan) {
    const offer = await fulfilOfferPayment(fulfilInput);

    /* Scheduled rather than awaited, so the reader is not left watching a
       spinner while Resend works through one email per lesson. */
    for (const booking of offer.notifications) {
      after(() => sendBookingNotifications({ kind: "created", booking }));
    }

    /* `confirmed` the moment any session became a booking. A plan where one
       session lost its slot is genuinely part booked, and the honest place to
       show that is the bookings page, which lists what exists. */
    const booked = offer.created + offer.alreadyFulfilled;
    state = booked > 0
      ? "confirmed"
      : offer.rejected.some((row) => row.reason === "slot_taken")
        ? "taken"
        : "failed";

    /* The lead session's booking, which is what the confirmation page links to.
       Read back from the hold rather than taken from `notifications`, because a
       double click returns `already_fulfilled` with no notifications at all and
       the reader would otherwise be told "confirmed" and given nowhere to go. */
    const lead = await holdByReference(reference);
    bookingId = lead?.bookingId ?? null;

    await audit({
      actorId: user.id,
      action: booked > 0 ? "payment.fulfilled" : "payment.rejected",
      entityType: "offer",
      entityId: offer.offerId,
      detail: {
        reference,
        provider,
        amountMinor,
        currency: hold.currency,
        created: offer.created,
        alreadyFulfilled: offer.alreadyFulfilled,
        rejected: offer.rejected,
        /* A session whose hold was taken over leaves no `payments` row behind,
           so it never reaches the refund queue. Naming it here is the only
           record that it happened. */
        missing: offer.missing,
      },
    });

    if (offer.rejected.length > 0 || offer.missing > 0) {
      console.error(
        `[checkout] ${offer.rejected.length} rejected and ${offer.missing} missing sessions of plan ${offer.offerId} on the simulated path.`,
      );
    }

    const planBody: CheckoutStatusResponse = {
      reference,
      state,
      provider,
      bookingId,
      bookingHref: bookingId ? `/account/bookings/${reference}` : null,
      startsAt: hold.startsAt.toISOString(),
      endsAt: hold.endsAt.toISOString(),
      timezone: hold.timezone,
      expiresAt: hold.expiresAt.toISOString(),
      message: messageFor(state, booked),
    };

    return NextResponse.json(planBody, { headers: NO_STORE });
  }

  const result = await fulfilPayment(fulfilInput);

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
    /* S7: a class that filled up in the seconds since checkout started reads
       the same as an ordinary taken slot to the reader ("someone else got
       there first"), not as a generic failure. No real money moved on the
       simulated path, so there is no refund question here at all, unlike the
       Stripe and PayPal branches of this same rejection. */
    state = result.reason === "slot_taken" || result.reason === "occurrence_full" ? "taken" : "failed";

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
