import { after, NextResponse } from "next/server";

import type { PayPalCaptureResponse } from "@/lib/booking/api-types";
import { fulfilPayment } from "@/lib/booking/fulfil";
import { holdByReference } from "@/lib/booking/holds";
import { isBookingReference } from "@/lib/booking/reference";
import { audit } from "@/lib/audit";
import { sendBookingNotifications } from "@/lib/email";
import { capturePaypalOrder, refundPaypalCapture } from "@/lib/paypal";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * POST /api/paypal/capture
 *
 * Where a PayPal approval becomes a booking, called by the button's
 * `onApprove` the instant the reader finishes approving in the PayPal popup.
 *
 * This is the one place PayPal differs in shape from Stripe and PayHere: it
 * has no server-to-server notify of its own that the checkout FLOW depends
 * on, because the capture is a REST call this route makes itself rather than
 * something a provider calls back to tell us. `/api/paypal/webhook` still
 * exists and still matters (see that file), but it is a safety net for the
 * case this request never finishes, not the primary path.
 *
 * Everything downstream of `capturePaypalOrder` goes through `fulfilPayment`,
 * the same single writer of a booking, a lesson session, a ledger entry and a
 * payment that the Stripe webhook and the PayHere notify handler already use.
 * There is no second way to create these rows, and this route does not
 * become one.
 *
 * `fulfilPayment`'s own idempotency is what makes this route SAFE to be a
 * second writer alongside the webhook for the exact same capture: both call
 * it with the same `providerPaymentId` (the capture id), so whichever one
 * gets there first inserts the `payments` row and does the real work, and the
 * other one's insert conflicts and comes back `already_fulfilled`. Nothing
 * here needs to coordinate with the webhook, because the database already
 * does.
 */

const NO_STORE = { "Cache-Control": "no-store" } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string, status: number) {
  const body: PayPalCaptureResponse = { ok: false, message };
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return fail("Please sign in to finish this payment.", 401);
  }

  const requestBody: unknown = await request.json().catch(() => null);
  const orderId =
    isRecord(requestBody) && typeof requestBody.orderId === "string"
      ? requestBody.orderId.trim()
      : "";

  if (!orderId) {
    return fail("We could not read that request.", 400);
  }

  const capture = await capturePaypalOrder(orderId);

  if (!capture.ok) {
    console.error(`[paypal] capture failed for order ${orderId}: ${capture.error}`);
    return fail(
      "PayPal could not complete this payment. Nothing has been charged, so please try again.",
      502,
    );
  }

  if (!isBookingReference(capture.reference)) {
    /* capturePaypalOrder already refuses a capture whose custom_id is
       missing or unusable, so this is unreachable through our own checkout.
       The money still moved by this point, so it is named rather than
       silently dropped: a human has to find this in the log and refund it by
       hand, because there is no reference here to run fulfilPayment against
       at all. */
    console.error(
      `[paypal] capture ${capture.providerPaymentId} settled with an unusable reference "${capture.reference}". It needs a manual refund.`,
    );
    return fail(
      "PayPal took the payment but we could not match it to a booking. Please contact us with your PayPal receipt.",
      502,
    );
  }

  const hold = await holdByReference(capture.reference);

  /* The student who started this checkout, and nobody else, matching every
     other reference-addressed endpoint in this flow. Money has already
     moved by this point, so refusing here does not undo the charge; it stops
     a stranger who has learned an order id from using someone else's
     approved PayPal payment to read anything about a booking that is not
     theirs. Fulfilment below is unaffected either way, because it always
     books the hold's OWN student, never the caller. */
  if (hold && hold.studentId !== user.id) {
    return fail("That checkout could not be found.", 404);
  }

  const result = await fulfilPayment({
    provider: "paypal",
    providerPaymentId: capture.providerPaymentId,
    reference: capture.reference,
    amountMinor: capture.amountMinor,
    currency: capture.currency,
    paidAt: capture.paidAt,
    rawPayload: capture.rawPayload,
  });

  if (result.status === "created") {
    /* Scheduled rather than awaited, same reasoning as every other provider:
       a slow mailer must not hold up the answer the button is waiting on. */
    const notify = result.notify;
    after(() => sendBookingNotifications({ kind: "created", booking: notify }));

    await audit({
      actorId: user.id,
      action: "payment.fulfilled",
      entityType: "booking",
      entityId: result.bookingId,
      detail: {
        reference: capture.reference,
        provider: "paypal",
        providerPaymentId: capture.providerPaymentId,
        amountMinor: capture.amountMinor,
        currency: capture.currency,
      },
    });

    const okBody: PayPalCaptureResponse = { ok: true, reference: capture.reference };
    return NextResponse.json(okBody, { headers: NO_STORE });
  }

  if (result.status === "already_fulfilled") {
    /* Either the webhook safety net already did this work, or this is a
       retried request for a capture already handled. Either way the booking
       already exists (or the reference is already settled some other way),
       so the reader is sent on exactly as if this call had created it. */
    console.info(`[paypal] capture ${capture.providerPaymentId} for ${capture.reference} was already fulfilled`);
    const okBody: PayPalCaptureResponse = { ok: true, reference: capture.reference };
    return NextResponse.json(okBody, { headers: NO_STORE });
  }

  /*
   * Rejected. Real money has been captured by PayPal and there is no booking
   * behind it: the same "payment recorded, no booking, a refund somebody has
   * to make" state every provider can produce (fulfil.ts's own doc comment).
   *
   * One reason gets an automatic refund rather than joining that queue: an
   * occurrence that filled up in the seconds between this checkout starting
   * and this capture landing is nobody's fault and nothing the reader can
   * fix by retrying, so it is refunded synchronously, right here, the same
   * decision made for the equivalent Stripe case (S7 contract, section 8).
   * Every other rejection reason is left in the standard queue untouched:
   * none of them are "try again and it will work", so guessing at a refund
   * for those would be making a call a person should make.
   */
  let message =
    "We could not finish this booking. Nothing further will be taken. If your PayPal payment went through, please contact us and we will sort out a refund.";

  if (result.reason === "occurrence_full") {
    const refunded = await refundPaypalCapture(capture.providerPaymentId);
    message = refunded
      ? "That class filled up in the moment you were paying. You have not been charged: your PayPal payment has been refunded automatically."
      : "That class filled up in the moment you were paying. We are refunding your PayPal payment; if you do not see it within a few days, please contact us.";
    console.error(
      `[paypal] fulfilment rejected occurrence_full for ${capture.reference}; refund ${
        refunded ? "issued" : "FAILED, needs a human"
      }.`,
    );
  } else {
    console.error(
      `[paypal] fulfilment rejected for ${capture.reference}: ${result.reason}. Payment ${capture.providerPaymentId} needs refunding.`,
    );
  }

  await audit({
    actorId: user.id,
    action: "payment.rejected",
    entityType: "payment",
    entityId: result.paymentId ?? capture.providerPaymentId,
    detail: {
      reference: capture.reference,
      provider: "paypal",
      providerPaymentId: capture.providerPaymentId,
      reason: result.reason,
      amountMinor: capture.amountMinor,
      currency: capture.currency,
    },
  });

  /* 200, matching /api/checkout/[reference]/simulate: this request was
     handled completely, the outcome is just not a good one. `ok: false` is
     what tells the reader that, not the transport status. */
  return fail(message, 200);
}
