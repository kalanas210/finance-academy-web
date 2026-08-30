import { after, NextResponse } from "next/server";

import { audit } from "@/lib/audit";
import { fulfilPayment } from "@/lib/booking/fulfil";
import { fulfilOfferPayment, offerHoldsFor } from "@/lib/booking/offer-fulfil";
import { sendBookingNotifications } from "@/lib/email";
import { MAX_AMOUNT_MINOR, toMinor } from "@/lib/money";
import { PAYHERE_STATUS, verifyNotification } from "@/lib/payhere";
import type { Currency } from "@/lib/regions";

export const dynamic = "force-dynamic";

/**
 * POST /api/payhere/notify, PayHere's server-to-server callback.
 *
 * The only trustworthy confirmation that rupees moved, and now the only place a
 * Sri Lankan booking is created. The browser redirect that follows a PayHere
 * checkout can be forged, arrives before this does, or never arrives at all if
 * the student closes the tab, so nothing about it is allowed to write a row.
 * This handler used to verify the signature correctly and then throw the result
 * away with a TODO; that was the lost-booking bug.
 *
 * The signature check is unchanged and is the authentication for this route: it
 * carries no session cookie and no `ll_region` cookie, so reading a session or
 * detecting a region here would produce a signed-out user and a "global" region
 * on every Sri Lankan booking. The student and the price come from the hold row
 * looked up by our own reference, which PayHere echoes back as `order_id`.
 *
 * PayHere signs a set of named fields rather than the body, so `formData()` is
 * correct here and the Stripe route's raw-text reading is not.
 */

const SUPPORTED_CURRENCIES = ["LKR", "NZD", "AUD", "USD"] as const;

function toCurrency(code: string): Currency | null {
  const upper = code.toUpperCase().trim();
  return SUPPORTED_CURRENCIES.find((supported) => supported === upper) ?? null;
}

/**
 * PayHere reports MAJOR units with two decimals, as a string.
 *
 * The whole flow signs and posts major units, so this is the one boundary where
 * they are converted back. `toMinor` rounds rather than truncating, because
 * "19.99" read as a double is 1998.9999999999998 and every truncating variant
 * undercharges by a cent. It throws outside int4, which in rupees is a real
 * possibility rather than a theoretical one.
 */
function parseAmountMinor(raw: string): number | null {
  const major = Number(raw.replace(/,/g, "").trim());
  if (!Number.isFinite(major) || major < 0) return null;

  try {
    const minor = toMinor(major);
    return minor <= MAX_AMOUNT_MINOR ? minor : null;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const form = await request.formData();

  const payload = {
    merchant_id: String(form.get("merchant_id") ?? ""),
    order_id: String(form.get("order_id") ?? ""),
    payhere_amount: String(form.get("payhere_amount") ?? ""),
    payhere_currency: String(form.get("payhere_currency") ?? ""),
    status_code: String(form.get("status_code") ?? ""),
    md5sig: String(form.get("md5sig") ?? ""),
    payment_id: String(form.get("payment_id") ?? ""),
  };

  if (!verifyNotification(payload)) {
    console.warn("[payhere] signature mismatch for order", payload.order_id);
    return new NextResponse("invalid signature", { status: 400 });
  }

  /* Everything PayHere sent, for reconciliation, minus the signature itself:
     it has served its purpose above and there is no reason to keep a hash of
     the merchant secret alongside the row it protected. */
  const rawPayload: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (key === "md5sig") continue;
    if (typeof value === "string") rawPayload[key] = value;
  }

  if (payload.status_code !== PAYHERE_STATUS.SUCCESS) {
    /* Nothing to write. A pending or failed payment leaves the hold alone, and
       it lapses within fifteen minutes so the teacher's slot frees itself. A
       chargeback is logged loudly because it is money leaving after a lesson
       was booked, and there is no admin screen for it until a later session. */
    const label =
      payload.status_code === PAYHERE_STATUS.CHARGEBACK ? "CHARGEBACK" : "not completed";
    console.info(`[payhere] payment ${label}`, payload.order_id, payload.status_code);
    return new NextResponse("ok", { status: 200 });
  }

  const reference = payload.order_id;
  const amountMinor = parseAmountMinor(payload.payhere_amount);
  const currency = toCurrency(payload.payhere_currency);

  /*
   * An amount or a currency we cannot read at all.
   *
   * Deliberately does NOT invent a number to pass on: `payments.amount_minor`
   * would then hold a figure nobody charged, which is worse than holding
   * nothing. The verified body goes into an audit row instead, so a real
   * payment is still traceable and refundable by hand, and the 200 stops
   * PayHere retrying a message that will read exactly the same next time.
   */
  if (amountMinor === null || !currency) {
    console.error(
      `[payhere] SUCCESS for ${reference} carried an amount or currency this platform cannot read ` +
        `(${payload.payhere_amount} ${payload.payhere_currency}). No booking has been created.`,
    );
    await audit({
      actorId: null,
      action: "payment.rejected",
      entityType: "payment",
      entityId: payload.payment_id || reference,
      detail: { reference, provider: "payhere", reason: "unreadable_amount", payload: rawPayload },
      request: "none",
    });
    return new NextResponse("ok", { status: 200 });
  }

  /* PayHere always sends a payment id on success. The fallback keeps the
     idempotency key non-empty if one ever does not arrive, and it is
     deterministic per order, so a redelivery still collides on the unique index
     instead of writing a second booking. */
  const providerPaymentId = payload.payment_id || `PAYHERE-${reference}`;

  const fulfilInput = {
    provider: "payhere",
    providerPaymentId,
    reference,
    amountMinor,
    currency,
    paidAt: new Date(),
    rawPayload,
  } as const;

  /*
   * A custom plan is one charge and several lessons.
   *
   * The plan is found through `booking_holds.offer_id`, a foreign key on our own
   * row reached from the reference PayHere echoed back as `order_id`. Nothing is
   * read out of a custom field, deliberately: PayHere's `md5sig` covers only
   * merchant_id, order_id, payhere_amount, payhere_currency, status_code and the
   * secret, so a custom field is unsigned, and an unsigned value choosing which
   * bookings to create would be a hole a payer could walk through.
   */
  const plan = await offerHoldsFor(reference);

  if (plan) {
    const offer = await fulfilOfferPayment(fulfilInput);

    for (const booking of offer.notifications) {
      after(() => sendBookingNotifications({ kind: "created", booking }));
    }

    console.info(
      `[payhere] plan ${offer.offerId} paid by ${reference}: ${offer.created} booked, ` +
        `${offer.alreadyFulfilled} already done, ${offer.rejected.length} rejected, ` +
        `${offer.missing} with no hold left.`,
    );

    await audit({
      actorId: null,
      action: offer.created > 0 ? "payment.fulfilled" : "payment.rejected",
      entityType: "offer",
      entityId: offer.offerId,
      detail: {
        reference,
        provider: "payhere",
        providerPaymentId,
        amountMinor,
        currency,
        created: offer.created,
        alreadyFulfilled: offer.alreadyFulfilled,
        rejected: offer.rejected,
        /* No `payments` row exists for a session whose hold was taken over, so
           the refund queue will not carry it. This row is the record. */
        missing: offer.missing,
      },
      request: "none",
    });

    if (offer.rejected.length > 0 || offer.missing > 0) {
      /* PayHere has no refund API at all, so this one is a human job and this
         line plus the audit row are how that human finds out. */
      console.error(
        `[payhere] ${offer.rejected.length} rejected and ${offer.missing} missing sessions of ` +
          `plan ${offer.offerId}. Payment ${providerPaymentId} is partly unspent and needs ` +
          `refunding by hand.`,
      );
    }

    return new NextResponse("ok", { status: 200 });
  }

  const result = await fulfilPayment(fulfilInput);

  if (result.status === "created") {
    /* Scheduled rather than awaited. PayHere retries a notification it does not
       hear back from, and holding the 200 behind Resend would earn a second
       delivery of a message already handled. */
    const notify = result.notify;
    after(() => sendBookingNotifications({ kind: "created", booking: notify }));

    console.info("[payhere] payment success", reference, providerPaymentId);
    await audit({
      actorId: null,
      action: "payment.fulfilled",
      entityType: "booking",
      entityId: result.bookingId,
      detail: { reference, provider: "payhere", providerPaymentId, amountMinor, currency },
      request: "none",
    });
  } else if (result.status === "already_fulfilled") {
    console.info("[payhere] notification replayed for", reference);
  } else {
    /* Terminal: rupees moved and there is no lesson behind them. PayHere has no
       refund API, so this one is a human job, and the audit row plus this line
       are how that human finds out. */
    console.error(
      `[payhere] fulfilment rejected for ${reference}: ${result.reason}. Payment ${providerPaymentId} needs refunding by hand.`,
    );
    await audit({
      actorId: null,
      action: "payment.rejected",
      entityType: "payment",
      entityId: result.paymentId ?? providerPaymentId,
      detail: {
        reference,
        provider: "payhere",
        providerPaymentId,
        reason: result.reason,
        amountMinor,
        currency,
      },
      request: "none",
    });
  }

  /* 200 for every outcome that got this far, including a rejection: the
     message was understood and delivered, and a retry cannot change the answer. */
  return new NextResponse("ok", { status: 200 });
}
