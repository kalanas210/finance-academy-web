import { after, NextResponse } from "next/server";

import { fulfilPayment, recordRefund } from "@/lib/booking/fulfil";
import { isBookingReference } from "@/lib/booking/reference";
import { audit } from "@/lib/audit";
import { sendBookingNotifications } from "@/lib/email";
import { toMinor } from "@/lib/money";
import {
  paypalWebhookConfigured,
  paypalWebhookHeaders,
  refundPaypalCapture,
  verifyPaypalWebhook,
} from "@/lib/paypal";
import type { Currency } from "@/lib/regions";

export const dynamic = "force-dynamic";

/**
 * POST /api/paypal/webhook
 *
 * A safety net, not the primary path. `POST /api/paypal/capture` is what
 * normally turns an approved PayPal order into a booking, called directly by
 * the button the moment the reader approves: unlike Stripe and PayHere,
 * PayPal's capture is a REST call THIS APP makes, not a message a provider
 * calls back to deliver, so there is no notify this flow strictly depends on.
 *
 * What still makes this route worth having is the gap between "PayPal
 * confirms the capture succeeded" and "our server finishes writing the
 * booking": a closed tab, a killed process, a network blip on our side after
 * the money has already moved. PayPal fires `PAYMENT.CAPTURE.COMPLETED` for
 * every capture regardless of what triggered it, so this route calls the
 * SAME `fulfilPayment` with the SAME capture id `/api/paypal/capture` would
 * have used, and `fulfilPayment`'s own idempotency on
 * `(provider, provider_payment_id)` is what makes running it twice safe: one
 * inserts the payments row and does the work, the other conflicts and comes
 * back `already_fulfilled`. No coordination between the two routes is
 * needed, and neither can create the booking's session or ledger row twice.
 *
 * Three rules carried over from the Stripe and Whereby webhooks, for the
 * same reasons documented there:
 *
 * The RAW body, read with `request.text()` first and exactly once, because
 * `verifyPaypalWebhook` needs the exact bytes PayPal signed and re-serialising
 * a parsed object can never reproduce them.
 *
 * No session, no region. This request comes from PayPal, not a signed-in
 * student, so every audit row below passes `request: "none"`.
 *
 * Status codes are instructions to PayPal, not descriptions of our feelings.
 * A 400 means "do not retry, this could not be verified or understood". A 200
 * means "handled, stop", including for a fulfilment rejection, because no
 * amount of retrying makes a taken slot free.
 */

const SUPPORTED_CURRENCIES = ["LKR", "NZD", "AUD", "USD"] as const;

function toCurrency(code: string): Currency | null {
  const upper = code.toUpperCase();
  return SUPPORTED_CURRENCIES.find((supported) => supported === upper) ?? null;
}

type PaypalCaptureResource = {
  id?: string;
  status?: string;
  custom_id?: string;
  amount?: { currency_code?: string; value?: string };
  create_time?: string;
};

/**
 * A refund object, not a capture: PayPal's `PAYMENT.CAPTURE.REFUNDED` event
 * names the REFUND's own id in `resource.id`, never the capture it refunds.
 * The capture id (what `recordRefund` keys `payments` on, since that is what
 * `capturePaypalOrder` stored as `providerPaymentId`) has to be pulled out of
 * `resource.links`, the `rel: "up"` entry, whose `href` ends in
 * `/v2/payments/captures/{capture_id}`. This is the one place this codebase
 * reads a PayPal `links` array; every other call already has the id it needs
 * from its own response.
 */
type PaypalRefundResource = {
  id?: string;
  status?: string;
  amount?: { currency_code?: string; value?: string };
  update_time?: string;
  links?: { rel?: string; href?: string }[];
};

type PaypalWebhookEvent = {
  id?: string;
  event_type?: string;
  /** Shape depends on `event_type`: a capture object for COMPLETED, a refund
      object for REFUNDED. Each handler casts to the one it expects. */
  resource?: unknown;
};

/** The last non-empty path segment of the "up" link's href, or null. */
function captureIdFromRefundLinks(links: PaypalRefundResource["links"]): string | null {
  const up = links?.find((link) => link.rel === "up")?.href;
  if (!up) return null;
  const segments = up.split("/").filter(Boolean);
  return segments[segments.length - 1] ?? null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads only the fields this handler needs, trusting nothing about shape. */
function parseCaptureCompleted(rawBody: string): PaypalWebhookEvent | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  return isRecord(parsed) ? (parsed as PaypalWebhookEvent) : null;
}

async function handleCaptureCompleted(event: PaypalWebhookEvent): Promise<void> {
  const resource = event.resource as PaypalCaptureResource | undefined;
  const captureId = resource?.id;
  const reference = resource?.custom_id;
  const currencyCode = resource?.amount?.currency_code;
  const value = resource?.amount?.value;

  if (!captureId || !reference || !isBookingReference(reference) || !currencyCode || !value) {
    console.warn(
      `[paypal] webhook ${event.id ?? "?"} (PAYMENT.CAPTURE.COMPLETED) carried an unusable payload`,
      resource,
    );
    return;
  }

  const currency = toCurrency(currencyCode);
  if (!currency) {
    console.error(
      `[paypal] capture ${captureId} for ${reference} settled in ${currencyCode}, which is not a currency this platform charges. No booking has been created.`,
    );
    await audit({
      actorId: null,
      action: "payment.rejected",
      entityType: "payment",
      entityId: captureId,
      detail: { reference, provider: "paypal", reason: "currency_unsupported", currency: currencyCode },
      request: "none",
    });
    return;
  }

  let amountMinor: number;
  try {
    amountMinor = toMinor(Number.parseFloat(value));
  } catch (error) {
    console.error(`[paypal] webhook capture ${captureId} carried an unusable amount "${value}":`, error);
    return;
  }

  const result = await fulfilPayment({
    provider: "paypal",
    providerPaymentId: captureId,
    reference,
    amountMinor,
    currency,
    paidAt: resource?.create_time ? new Date(resource.create_time) : new Date(),
    rawPayload: event,
  });

  if (result.status === "created") {
    const notify = result.notify;
    after(() => sendBookingNotifications({ kind: "created", booking: notify }));

    await audit({
      actorId: null,
      action: "payment.fulfilled",
      entityType: "booking",
      entityId: result.bookingId,
      detail: {
        reference,
        provider: "paypal",
        providerPaymentId: captureId,
        amountMinor,
        currency,
        eventId: event.id,
      },
      request: "none",
    });
    return;
  }

  if (result.status === "already_fulfilled") {
    /* The common case: `/api/paypal/capture` already did this work and this
       delivery is the safety net finding nothing left to do. */
    console.info(`[paypal] webhook ${event.id ?? "?"} for ${reference} was already fulfilled`);
    return;
  }

  /* Rejected. See the identical comment in /api/paypal/capture/route.ts for
     the full reasoning: occurrence_full is refunded automatically here too,
     because this handler can just as easily be the one that lands first (the
     capture route's own request failing after PayPal already confirmed the
     capture is exactly the gap this webhook exists to cover). Every other
     rejection reason joins the standard refund queue untouched. */
  if (result.reason === "occurrence_full") {
    const refunded = await refundPaypalCapture(captureId);
    console.error(
      `[paypal] webhook fulfilment rejected occurrence_full for ${reference}; refund ${
        refunded ? "issued" : "FAILED, needs a human"
      }.`,
    );
  } else {
    console.error(
      `[paypal] webhook fulfilment rejected for ${reference}: ${result.reason}. Payment ${captureId} needs refunding.`,
    );
  }

  await audit({
    actorId: null,
    action: "payment.rejected",
    entityType: "payment",
    entityId: result.paymentId ?? captureId,
    detail: {
      reference,
      provider: "paypal",
      providerPaymentId: captureId,
      reason: result.reason,
      amountMinor,
      currency,
      eventId: event.id,
    },
    request: "none",
  });
}

/**
 * Integration gap closed during S7 assembly, not in the original contract:
 * `refundPaypalCapture` (called above for `occurrence_full`, and available
 * for a future admin-initiated PayPal refund) hits PayPal's API directly and
 * never itself touches our own `payments` row. For Stripe, the equivalent gap
 * does not exist, because creating a refund through Stripe's API makes Stripe
 * turn around and deliver `charge.refunded` to the SAME webhook this app
 * already subscribes to, and `handleChargeRefunded` is what calls
 * `recordRefund`. PayPal's `PAYMENT.CAPTURE.REFUNDED` event is that same
 * closing-the-loop delivery for PayPal, so leaving it unhandled meant every
 * PayPal refund, automatic or manual, left `payments.status` reading `paid`
 * forever: `select * from payments where status = 'paid' and booking_id is
 * null`, the refund queue CLAUDE.md documents by name, would keep listing a
 * payment that has already been refunded and invite a human to refund it
 * again.
 *
 * The capture id `recordRefund` needs is not `resource.id`, which names the
 * REFUND, not the capture: it comes from `resource.links`'s `rel: "up"` entry
 * instead (see `captureIdFromRefundLinks`'s own comment). `refundedMinor` is
 * PayPal's own reported amount for this one refund event, which is what
 * `recordRefund` expects for a provider (like PayPal) that reports each
 * refund's own size rather than a running cumulative total the way Stripe's
 * `charge.amount_refunded` does; either shape is safe to replay, because
 * `recordRefund` clamps to what was actually charged.
 */
async function handleCaptureRefunded(event: PaypalWebhookEvent): Promise<void> {
  const resource = event.resource as PaypalRefundResource | undefined;
  const captureId = captureIdFromRefundLinks(resource?.links);
  const currencyCode = resource?.amount?.currency_code;
  const value = resource?.amount?.value;

  if (!captureId || !currencyCode || !value) {
    console.warn(
      `[paypal] webhook ${event.id ?? "?"} (PAYMENT.CAPTURE.REFUNDED) carried an unusable payload`,
      resource,
    );
    return;
  }

  let refundedMinor: number;
  try {
    refundedMinor = toMinor(Number.parseFloat(value));
  } catch (error) {
    console.error(
      `[paypal] webhook refund of capture ${captureId} carried an unusable amount "${value}":`,
      error,
    );
    return;
  }

  const result = await recordRefund({
    provider: "paypal",
    providerPaymentId: captureId,
    refundedMinor,
    refundedAt: resource?.update_time ? new Date(resource.update_time) : new Date(),
    rawPayload: event,
  });

  if (!result.ok) {
    /* Not an error: a refund PayPal made on a capture this platform never
       recorded (a manual refund through PayPal's own dashboard for a payment
       predating this route, for instance) has nothing here to update. */
    console.warn(
      `[paypal] refund webhook for capture ${captureId} found no matching payments row`,
    );
    return;
  }

  console.info(`[paypal] recorded a refund of capture ${captureId}: ${refundedMinor} minor units`);
}

export async function POST(request: Request) {
  /* First, once, and before anything else touches the body. */
  const rawBody = await request.text();

  if (!paypalWebhookConfigured()) {
    console.error(
      "[paypal] a webhook arrived but PAYPAL_WEBHOOK_ID is not set, so it cannot be verified",
    );
    return new NextResponse("webhook id not configured", { status: 400 });
  }

  const headers = paypalWebhookHeaders(request.headers);
  const verified = await verifyPaypalWebhook({ headers, rawBody });

  /* A bad signature is either a misconfigured webhook id or a forgery, and
     neither is fixed by sending the same message again. */
  if (!verified) return new NextResponse("invalid signature", { status: 400 });

  const event = parseCaptureCompleted(rawBody);
  if (!event) return new NextResponse("invalid payload", { status: 400 });

  switch (event.event_type) {
    case "PAYMENT.CAPTURE.COMPLETED":
      await handleCaptureCompleted(event);
      break;

    case "PAYMENT.CAPTURE.REFUNDED":
      await handleCaptureRefunded(event);
      break;

    default:
      /* Everything else is acknowledged and ignored, exactly like the Stripe
         webhook: PayPal sends a great deal more than this app subscribes to,
         and a 200 is how you tell it to stop trying. */
      break;
  }

  return new NextResponse("ok", { status: 200 });
}
