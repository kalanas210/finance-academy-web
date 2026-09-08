import { NextResponse } from "next/server";
import type Stripe from "stripe";

import { audit } from "@/lib/audit";
import { fulfilOrderPayment, recordRefund } from "@/lib/booking/order-fulfil";
import type { Currency } from "@/lib/regions";
import { stripeWebhookConfigured, verifyStripeEvent } from "@/lib/stripe";

export const dynamic = "force-dynamic";

/**
 * POST /api/stripe/webhook
 *
 * The only place a Stripe payment becomes a paid order. The browser is never
 * allowed to write: it confirms the card, gets redirected to a waiting page and
 * polls, while this handler does the actual work. Since S12 (Whereby/PayHere/
 * PayPal/offers/groups/the old gig-checkout flow all retired), this is also
 * the ONLY kind of Stripe intent this app creates: every PaymentIntent carries
 * `metadata.kind === "order"` and is routed to `fulfilOrderPayment`.
 *
 * Three rules run through this file.
 *
 * The RAW body. Stripe signs the exact bytes it sent, so `await request.text()`
 * runs first, exactly once, and the parsed object comes from the verified
 * string afterwards. Parsing first and re-serialising produces a payload that
 * can never verify, because key order, whitespace and number formatting all
 * move. There is no `bodyParser` switch to turn off in the App Router: reading
 * the text IS the raw body.
 *
 * No session, no region. This request comes from Stripe. It carries no session
 * cookie and no `ll_region` cookie, so `getCurrentUser()` would be null and
 * `getRegion()` would quietly answer "global" and stamp every row USD. The
 * student's identity and the order's region come from the `orders` row, looked
 * up by our own reference, which was frozen when the student was quoted.
 *
 * Status codes are instructions to Stripe, not descriptions of our feelings. A
 * 400 means "do not retry, the signature was wrong". A 500 means "please retry,
 * something transient broke", which is why nothing below catches a database
 * error. A 200 means "handled, stop", including for a rejection, because no
 * amount of retrying makes an unpaid order paid.
 *
 * Every audit row written here has `actor: null`, and none of them may ever
 * grow one. S13 made the audit actor a `{ kind, id }` pair because
 * `audit_log.actor_id` now holds ids from two tables, `user` and `admin_users`;
 * Stripe is a row in neither, and the alternative on offer - reaching into the
 * `orders` row for the student and filing these under their name - would be a
 * false answer to the only question the table exists to answer. These four rows
 * all record a payment this platform REFUSED or a refund it observed, not
 * something a person did. The one place the student's own act is recorded is
 * `order.paid`, written inside `fulfilOrderPayment`'s transaction, where the
 * student id comes off the order row rather than out of this request.
 */

const SUPPORTED_CURRENCIES = ["LKR", "NZD", "AUD", "USD"] as const;

/** Stripe reports a lowercase ISO code; our enum is uppercase and has four members. */
function toCurrency(code: string): Currency | null {
  const upper = code.toUpperCase();
  return SUPPORTED_CURRENCIES.find((supported) => supported === upper) ?? null;
}

/** Stripe timestamps are seconds since the epoch, not milliseconds. */
function eventTime(event: Stripe.Event): Date {
  return new Date(event.created * 1000);
}

async function handlePaymentIntentSucceeded(
  event: Stripe.Event,
  intent: Stripe.PaymentIntent,
): Promise<void> {
  /* Our own reference, put there when the intent was created. Anything without
     one was not created by this app: acknowledge it and move on rather than
     inventing a booking for somebody else's charge. */
  const reference = intent.metadata?.reference;
  if (!reference) {
    console.warn(`[stripe] ${intent.id} succeeded with no reference in its metadata`);
    return;
  }

  const currency = toCurrency(intent.currency);
  if (!currency) {
    /* Unreachable through our own checkout, which only ever creates intents in
       the four currencies the marketplace supports, so this is a charge we
       cannot reconcile and a human has to look at it. */
    console.error(
      `[stripe] ${intent.id} for ${reference} settled in ${intent.currency}, which is not a currency this platform charges. No booking has been created.`,
    );
    await audit({
      actor: null,
      action: "payment.rejected",
      entityType: "payment",
      entityId: intent.id,
      detail: { reference, reason: "currency_unsupported", currency: intent.currency },
      request: "none",
    });
    return;
  }

  /*
   * S12: this is now the ONLY kind of PaymentIntent this app ever creates.
   * `kind: "order"` is stamped by `startOrderCheckout`
   * (`src/lib/booking/order-checkout.ts`); the gig/group/offer path that used
   * to run below this check (`fulfilPayment`, `offerHoldsFor`) is retired
   * along with `gigs`/`bookings`/`booking_holds`/`offers`. An intent with no
   * such metadata was not created by this app's own checkout and is logged
   * rather than guessed at.
   */
  if (intent.metadata?.kind !== "order") {
    console.error(
      `[stripe] ${intent.id} for ${reference} carries no recognised metadata.kind; no order was created.`,
    );
    await audit({
      actor: null,
      action: "payment.rejected",
      entityType: "payment",
      entityId: intent.id,
      detail: { reference, reason: "unrecognised_intent" },
      request: "none",
    });
    return;
  }

  const result = await fulfilOrderPayment({
    provider: "stripe",
    providerPaymentId: intent.id,
    reference,
    amountMinor: intent.amount_received,
    currency,
    paidAt: eventTime(event),
    rawPayload: event,
  });

  if (result.status === "created") {
    await audit({
      actor: null,
      action: "payment.fulfilled",
      entityType: "order",
      entityId: result.orderId,
      detail: {
        reference,
        provider: "stripe",
        providerPaymentId: intent.id,
        amountMinor: intent.amount_received,
        currency,
        eventId: event.id,
      },
      request: "none",
    });
    return;
  }

  if (result.status === "already_fulfilled") {
    console.info(`[stripe] ${event.id} for ${reference} (order) was already fulfilled`);
    return;
  }

  /* Terminal. The money moved, the payment row exists with no order behind
     it, and it needs refunding by hand. Answering 200 stops Stripe retrying
     a condition a retry cannot fix; the audit row and the log are how a
     person finds out. */
  console.error(
    `[stripe] order fulfilment rejected for ${reference}: ${result.reason}. Payment ${intent.id} needs refunding.`,
  );
  await audit({
    actor: null,
    action: "payment.rejected",
    entityType: "payment",
    entityId: result.paymentId ?? intent.id,
    detail: {
      reference,
      provider: "stripe",
      providerPaymentId: intent.id,
      reason: result.reason,
      amountMinor: intent.amount_received,
      currency,
      eventId: event.id,
    },
    request: "none",
  });
}

async function handleChargeRefunded(event: Stripe.Event, charge: Stripe.Charge): Promise<void> {
  /* The payment row is keyed by the PaymentIntent id, not the charge id, so an
     expanded object has to be narrowed back to its id. */
  const paymentIntentId =
    typeof charge.payment_intent === "string"
      ? charge.payment_intent
      : (charge.payment_intent?.id ?? null);

  if (!paymentIntentId) {
    console.warn(`[stripe] refund on charge ${charge.id} has no payment intent to match`);
    return;
  }

  const result = await recordRefund({
    provider: "stripe",
    providerPaymentId: paymentIntentId,
    /* Cumulative for the charge, which is what makes a replayed event harmless:
       setting the same total twice changes nothing. */
    refundedMinor: charge.amount_refunded,
    refundedAt: eventTime(event),
    rawPayload: event,
  });

  if (!result.ok) {
    console.warn(
      `[stripe] refund recorded by Stripe for ${paymentIntentId}, which this platform has no payment row for`,
    );
  }
}

export async function POST(request: Request) {
  /* First, once, and before anything else touches the body. */
  const rawBody = await request.text();
  const signature = request.headers.get("stripe-signature");

  if (!stripeWebhookConfigured()) {
    /* A deployment holding a secret key with no webhook secret can take money
       it has no way to confirm, which is exactly the state /api/status reports
       separately so it is visible before it costs anyone a lesson. */
    console.error(
      "[stripe] a webhook arrived but STRIPE_WEBHOOK_SECRET is not set, so it cannot be verified",
    );
    return new NextResponse("webhook secret not configured", { status: 400 });
  }

  const event = await verifyStripeEvent(rawBody, signature);

  /* A bad signature is either a misconfigured secret or a forgery, and neither
     is fixed by sending the same message again. */
  if (!event) return new NextResponse("invalid signature", { status: 400 });

  switch (event.type) {
    case "payment_intent.succeeded":
      await handlePaymentIntentSucceeded(event, event.data.object);
      break;

    case "charge.refunded":
      await handleChargeRefunded(event, event.data.object);
      break;

    case "payment_intent.payment_failed":
    case "payment_intent.canceled":
      /* Nothing to write. No booking was ever created, and the hold lapses on
         its own within fifteen minutes, which frees the slot without anyone
         having to decide whether the student is coming back. */
      console.info(`[stripe] ${event.type} for ${event.data.object.id}`);
      break;

    default:
      /* Everything else is acknowledged and ignored. Stripe sends a great deal
         more than this app subscribes to, and a 200 is how you tell it to stop
         trying. */
      break;
  }

  return new NextResponse("ok", { status: 200 });
}
