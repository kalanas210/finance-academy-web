import { after, NextResponse } from "next/server";
import type Stripe from "stripe";

import { audit } from "@/lib/audit";
import { fulfilPayment, recordRefund } from "@/lib/booking/fulfil";
import { fulfilOfferPayment, offerHoldsFor } from "@/lib/booking/offer-fulfil";
import { fulfilOrderPayment } from "@/lib/booking/order-fulfil";
import { sendBookingNotifications } from "@/lib/email";
import type { Currency } from "@/lib/regions";
import { getStripe, stripeWebhookConfigured, verifyStripeEvent } from "@/lib/stripe";

export const dynamic = "force-dynamic";

/**
 * POST /api/stripe/webhook
 *
 * The only place a Stripe payment becomes a booking. The browser is never
 * allowed to write: it confirms the card, gets redirected to a waiting page and
 * polls, while this handler does the actual work. That inversion is the fix for
 * the lost-booking bug the rebuild inherited, where a closed tab between the
 * card form and our server meant a real charge and no lesson.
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
 * student's identity and the booking's region come from the hold row, looked up
 * by our own reference, which was frozen when the student was quoted.
 *
 * Status codes are instructions to Stripe, not descriptions of our feelings. A
 * 400 means "do not retry, the signature was wrong". A 500 means "please retry,
 * something transient broke", which is why nothing below catches a database
 * error. A 200 means "handled, stop", including for a rejection, because no
 * amount of retrying makes a taken slot free.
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
      actorId: null,
      action: "payment.rejected",
      entityType: "payment",
      entityId: intent.id,
      detail: { reference, reason: "currency_unsupported", currency: intent.currency },
      request: "none",
    });
    return;
  }

  const fulfilInput = {
    provider: "stripe",
    /* The PaymentIntent id, which is stable across every delivery and retry of
       this event, so the unique index on (provider, provider_payment_id) makes
       a replay a no-op. */
    providerPaymentId: intent.id,
    reference,
    /* What was actually captured, not what was requested. */
    amountMinor: intent.amount_received,
    currency,
    paidAt: eventTime(event),
    rawPayload: event,
  } as const;

  /*
   * S9 orders. `kind: "order"` is the one metadata field nothing else in this
   * codebase sets (checked against this file's own `fulfilInput` above and
   * against `chat/offer-checkout.ts`'s metadata block), so this intent was
   * created by `startOrderCheckout` and is routed to `fulfilOrderPayment`
   * instead of the gig/group/offer path below. An order has no slot, no hold
   * and no lesson session, so there is nothing here for `offerHoldsFor` or
   * `fulfilPayment` to do with it.
   */
  if (intent.metadata?.kind === "order") {
    const result = await fulfilOrderPayment({
      provider: "stripe",
      providerPaymentId: fulfilInput.providerPaymentId,
      reference: fulfilInput.reference,
      amountMinor: fulfilInput.amountMinor,
      currency: fulfilInput.currency,
      paidAt: fulfilInput.paidAt,
      rawPayload: fulfilInput.rawPayload,
    });

    if (result.status === "created") {
      await audit({
        actorId: null,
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
       person finds out, exactly as the gig/group/offer path below does. */
    console.error(
      `[stripe] order fulfilment rejected for ${reference}: ${result.reason}. Payment ${intent.id} needs refunding.`,
    );
    await audit({
      actorId: null,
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
    return;
  }

  /*
   * A custom plan is one charge and several lessons.
   *
   * `offerHoldsFor` is one indexed read on the reference Stripe echoed back. It
   * answers null for every ordinary single-lesson checkout, which is what this
   * route has always handled, so that path is unchanged below. When it answers a
   * group, `fulfilOfferPayment` calls the SAME `fulfilPayment` once per session,
   * so every booking, lesson session, ledger row and Whereby room is created by
   * the one writer S4 established.
   */
  const plan = await offerHoldsFor(reference);

  if (plan) {
    const offer = await fulfilOfferPayment(fulfilInput);

    /* One per booking that was actually created, scheduled rather than awaited
       for the reason the single-lesson path defers its email: Stripe retries a
       webhook it does not hear back from quickly. */
    for (const booking of offer.notifications) {
      after(() => sendBookingNotifications({ kind: "created", booking }));
    }

    await audit({
      actorId: null,
      action: offer.created > 0 ? "payment.fulfilled" : "payment.rejected",
      entityType: "offer",
      entityId: offer.offerId,
      detail: {
        reference,
        provider: "stripe",
        providerPaymentId: intent.id,
        amountMinor: intent.amount_received,
        currency,
        eventId: event.id,
        created: offer.created,
        alreadyFulfilled: offer.alreadyFulfilled,
        rejected: offer.rejected,
        /* A session whose hold was taken over before the payment landed has no
           reference left to write a `payments` row against, so it never reaches
           the refund queue. This is the only record that it happened. */
        missing: offer.missing,
      },
      request: "none",
    });

    /* Terminal for the sessions that failed: the money moved, those references
       have a payment row and no booking, and they need refunding by hand. A 200
       still goes back, because a retry cannot make a taken slot free. */
    if (offer.rejected.length > 0 || offer.missing > 0) {
      console.error(
        `[stripe] ${offer.rejected.length} rejected and ${offer.missing} missing sessions of ` +
          `plan ${offer.offerId}. Payment ${intent.id} is partly unspent and needs refunding.`,
      );
    }
    return;
  }

  const result = await fulfilPayment(fulfilInput);

  if (result.status === "created") {
    /* Scheduled rather than awaited: Stripe retries a webhook it does not hear
       back from quickly, and holding the 200 behind Resend would produce a
       second delivery of an event already handled. */
    const notify = result.notify;
    after(() => sendBookingNotifications({ kind: "created", booking: notify }));

    await audit({
      actorId: null,
      action: "payment.fulfilled",
      entityType: "booking",
      entityId: result.bookingId,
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
    console.info(`[stripe] ${event.id} for ${reference} was already fulfilled`);
    return;
  }

  /*
   * S7 groups, one reason gets an automatic refund rather than joining the
   * manual queue below: an occurrence that filled up in the seconds between
   * this checkout starting and this webhook landing is nobody's fault and
   * nothing a human decision improves, unlike every other rejection reason.
   *
   * This app's PaymentIntents use automatic capture (no `capture_method`
   * override), so the charge has already settled by the time this event
   * fires; there is no "refuse before the money moves" available here. The
   * refund is synchronous, in the webhook handler itself, with an
   * idempotency key derived from the reference so a replayed event refunds
   * once rather than twice. Failure is logged and swallowed, exactly like the
   * existing cancellation refund in `src/lib/booking-actions.ts`: this
   * handler must still answer 200, because a retry cannot make a taken seat
   * free, and the payment row with no booking behind it is still the queue a
   * human can fall back to.
   */
  if (result.reason === "occurrence_full") {
    const stripe = getStripe();
    if (stripe) {
      try {
        await stripe.refunds.create(
          { payment_intent: intent.id, metadata: { reference } },
          { idempotencyKey: `refund-occurrence-full-${reference}` },
        );
        console.error(
          `[stripe] fulfilment rejected occurrence_full for ${reference}; payment ${intent.id} refunded automatically.`,
        );
      } catch (error) {
        console.error(
          `[stripe] occurrence_full refund FAILED for ${reference} (payment ${intent.id}); needs a human.`,
          error,
        );
      }
    }
  }

  /* Terminal. The money moved, the payment row exists with no booking behind
     it, and it needs refunding by hand (unless the occurrence_full branch
     above already refunded it automatically). Answering 200 stops Stripe
     retrying a condition a retry cannot fix; the audit row and the log are
     how a person finds out. */
  console.error(
    `[stripe] fulfilment rejected for ${reference}: ${result.reason}. Payment ${intent.id} needs refunding.`,
  );
  await audit({
    actorId: null,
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
