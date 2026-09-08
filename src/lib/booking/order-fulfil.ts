import "server-only";

import { and, eq } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { requireDb } from "@/lib/db";
import { orders, payments } from "@/lib/db/schema";
import type { Currency } from "@/lib/regions";

/**
 * How long after a lesson (or, now, an order session) starts a payout batch
 * may pick its ledger row up.
 *
 * Relocated from `src/lib/booking/fulfil.ts` (S12), which no longer exists:
 * `fulfilPayment` and the gig/booking flow it served are retired along with
 * `gigs`/`bookings`/`booking_holds`/`lesson_sessions`, but the constant
 * itself is not booking-specific and `src/lib/ledger/order-session-ledger.ts`
 * still needs it for an order session's own `ledger_entries.available_at`.
 * Still 24 hours, unchanged since S4/S6.
 */
export const DISPUTE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The order analog of `fulfilPayment` (`src/lib/booking/fulfil.ts`), and
 * deliberately a separate, much smaller function rather than a branch bolted
 * onto it: an order has no slot to claim, no lesson session to create and no
 * Whereby room to provision, so this function's whole job (per
 * BUILD-PLAYBOOK-V2.md §4.7) is "mark this order's payment row paid, flip
 * `orders.status` to `paid`". No ledger entry yet either - that starts in S11,
 * once a session is actually scheduled against the hours bought here.
 *
 * The one piece of `fulfilPayment` worth keeping verbatim is its idempotency
 * design: the FIRST statement is the `payments` insert, guarded by
 * `.onConflictDoNothing` on `(provider, provider_payment_id)`, so a replayed
 * webhook blocks on the uncommitted row and comes back with zero rows rather
 * than racing a second write. `fulfilOrderPayment` never sees a PayHere or
 * PayPal provider (orders have no rupee path), but it does take `provider` as
 * a parameter, unlike an earlier draft of this function: a keyless
 * environment needs the same labelled "simulated" degradation
 * `providerFor`/`planFor` already give the gig/group/offer flows, per
 * CLAUDE.md's stack-wide rule that every integration degrades gracefully
 * rather than simply refusing to run. `orders.status` flips to `paid`
 * identically either way; only `payments.provider` (and therefore, later,
 * whether S11's payout query counts the row) differs.
 *
 * Types are defined locally rather than imported from `booking/fulfil.ts` or
 * `booking/api-types.ts` on purpose, so the order-payment path stays fully
 * decoupled from the gig/group/offer booking types.
 */

export type OrderFulfilInput = {
  /** "stripe" for a real webhook delivery, "simulated" for the keyless
      degradation path (`/api/orders/[reference]/simulate`) - the same two
      values `providerFor`/`planFor` already choose between for the gig/group/
      offer flows. Never "payhere"/"paypal"/"manual": orders have no rupee
      path and a free course never reaches Stripe in the first place. */
  provider: "stripe" | "simulated";
  /** The Stripe PaymentIntent id, or `SIM-<reference>` on the simulated path. */
  providerPaymentId: string;
  /** orders.reference. */
  reference: string;
  /** What was captured (or, simulated, what would have been), in minor units.
      Checked against the order either way. */
  amountMinor: number;
  currency: Currency;
  paidAt: Date;
  /** The verified webhook body, or the simulated route's own record, stored on
      payments.raw_payload. */
  rawPayload: unknown;
};

export type OrderFulfilRejection = "unknown_reference" | "amount_mismatch" | "currency_mismatch";

export type OrderFulfilResult =
  | { status: "created"; orderId: string; paymentId: string }
  | { status: "already_fulfilled"; orderId: string | null; paymentId: string }
  | { status: "rejected"; reason: OrderFulfilRejection; paymentId: string | null };

export async function fulfilOrderPayment(input: OrderFulfilInput): Promise<OrderFulfilResult> {
  /* A blank provider id cannot be made idempotent. Every caller builds it from
     a value it already has, so an empty one is our bug, not Stripe's; throwing
     turns it into a 500 and a retry rather than a silently duplicated write. */
  if (!input.providerPaymentId) {
    throw new Error(
      `fulfilOrderPayment called with an empty providerPaymentId for ${input.reference}`,
    );
  }

  const db = requireDb();

  return db.transaction(async (tx) => {
    /* Statement one, before anything else is read or written. Ordering is the
       whole idempotency design, exactly as in `fulfilPayment`. */
    const [inserted] = await tx
      .insert(payments)
      .values({
        provider: input.provider,
        status: "paid",
        orderId: input.reference,
        providerPaymentId: input.providerPaymentId,
        amountMinor: input.amountMinor,
        currency: input.currency,
        paidAt: input.paidAt,
        rawPayload: input.rawPayload ?? null,
      })
      .onConflictDoNothing({ target: [payments.provider, payments.providerPaymentId] })
      .returning({ id: payments.id, orderRowId: payments.orderRowId });

    if (!inserted) {
      const [existing] = await tx
        .select({ id: payments.id, orderRowId: payments.orderRowId })
        .from(payments)
        .where(
          and(
            eq(payments.provider, input.provider),
            eq(payments.providerPaymentId, input.providerPaymentId),
          ),
        )
        .limit(1);

      if (!existing) {
        throw new Error(
          `payments conflicted on ${input.provider}/${input.providerPaymentId} but no row was found`,
        );
      }

      return { status: "already_fulfilled", orderId: existing.orderRowId, paymentId: existing.id };
    }

    const paymentId = inserted.id;

    const reject = (reason: OrderFulfilRejection): OrderFulfilResult => {
      /* Loud, and naming the reference, because this is a real charge with no
         order to point it at. The refund queue is the same one query
         `fulfilPayment` already uses: payments where status is 'paid' and
         booking_id is null - a payment with no bookingId AND no orderRowId
         still falls out of it, unchanged. */
      console.error(
        `[order-fulfil] REJECTED ${reason} for ${input.reference} ` +
          `(${input.provider} ${input.providerPaymentId}). ` +
          `A payment exists with no order; it needs refunding.`,
      );
      return { status: "rejected", reason, paymentId };
    };

    const [order] = await tx
      .select({
        id: orders.id,
        studentId: orders.studentId,
        region: orders.region,
        amountMinor: orders.amountMinor,
        currency: orders.currency,
      })
      .from(orders)
      .where(eq(orders.reference, input.reference))
      .limit(1);

    if (!order) {
      return reject("unknown_reference");
    }

    /* Stamped as soon as the order is found, BEFORE the amount/currency
       checks below, exactly where `fulfilPayment` calls its own `stampPayer`:
       whoever this money belongs to, the payment row should say so even when
       it goes on to be rejected. The refund queue
       (`payments where status = 'paid' and booking_id is null`, and the order
       equivalent with `order_row_id is null`) is only useful to the human who
       runs it if it already knows who to refund. */
    await tx
      .update(payments)
      .set({ userId: order.studentId, region: order.region })
      .where(eq(payments.id, paymentId));

    /* Checked against the ORDER row, never against the provider's message,
       exactly the same discipline `fulfilPayment` holds against a hold. */
    if (input.amountMinor !== order.amountMinor) {
      return reject("amount_mismatch");
    }
    if (input.currency !== order.currency) {
      return reject("currency_mismatch");
    }

    /* Back-reference last, on success only: a rejected payment is deliberately
       left with `order_row_id` null, so the refund query above still finds
       it. */
    await tx.update(payments).set({ orderRowId: order.id }).where(eq(payments.id, paymentId));

    /* Guarded on the status this transaction expects to find, so a payment
       that somehow reaches this point twice for one order (it cannot today:
       the insert above already made a second delivery `already_fulfilled`)
       still cannot flip an already-paid order back through a stale write. */
    await tx
      .update(orders)
      .set({ status: "paid" })
      .where(and(eq(orders.id, order.id), eq(orders.status, "pending_payment")));

    /* Written inside the transaction, so an audit row about a payment that
       rolled back would be a lie. */
    await audit({
      /* The student whose order this is, read off the ROW rather than off a
         session: this runs from a webhook, where nobody is signed in and the
         only honest answer to "who bought this" is the one the order already
         records. `kind: "user"` because `orders.student_id` is a `user` id;
         S13's split means an "admin" kind here would send a reviewer looking
         in `admin_users` for a child's account. Not a flat `actor: null`
         either - Stripe delivered the message, but the purchase is the
         student's act and this is the row that says so.

         The column is nullable (`on delete set null`), so an order whose
         student account has since been deleted falls back to null, the system
         actor, which is exactly what `actorId: order.studentId` wrote before
         S13 gave the actor a kind. Defaulting to a kind with no id, or
         asserting the id is there, would either write an unresolvable pair or
         crash a webhook that has already taken the money. */
      actor: order.studentId ? { kind: "user", id: order.studentId } : null,
      action: "order.paid",
      entityType: "order",
      entityId: order.id,
      detail: {
        reference: input.reference,
        provider: input.provider,
        providerPaymentId: input.providerPaymentId,
        amountMinor: input.amountMinor,
        currency: input.currency,
        region: order.region,
      },
      /* The headers on this request belong to Stripe, not to the student. */
      request: "none",
      db: tx,
    });

    return { status: "created", orderId: order.id, paymentId };
  });
}

/**
 * Records money actually returned.
 *
 * Relocated from `src/lib/booking/fulfil.ts` (S12): genuinely
 * provider/booking-agnostic, since it matches `payments` by
 * `(provider, provider_payment_id)` and updates `refunded_minor`/`status`,
 * with zero dependency on `bookings`/`gigs`/`booking_holds` - the only
 * function `fulfilPayment`'s retirement could not simply take down with it.
 * Called by the Stripe `charge.refunded` webhook for a refund against ANY
 * payment, order-sourced included. Sets `payments.refunded_minor`,
 * `refunded_at` and `status`, and writes NO ledger row: the compensating
 * ledger entry is written at cancellation time, because that is when the
 * platform decided what it owed. `refundedMinor` is the provider's
 * CUMULATIVE refunded total for the charge, not the size of this one refund,
 * which is what Stripe sends and what makes a replayed event harmless.
 */
export async function recordRefund(input: {
  /** The database's `payment_provider` enum, spelled out locally rather than
      imported from a type that no longer exists, matching this file's own
      convention above. */
  provider: "stripe" | "payhere" | "paypal" | "simulated" | "manual";
  providerPaymentId: string;
  refundedMinor: number;
  refundedAt: Date;
  rawPayload: unknown;
}): Promise<{ ok: boolean; paymentId: string | null }> {
  const db = requireDb();

  const [payment] = await db
    .select({ id: payments.id, amountMinor: payments.amountMinor })
    .from(payments)
    .where(
      and(
        eq(payments.provider, input.provider),
        eq(payments.providerPaymentId, input.providerPaymentId),
      ),
    )
    .limit(1);

  if (!payment) return { ok: false, paymentId: null };

  /* Clamped, because `refunded_minor` is an int4 column and a provider total
     larger than what we charged means we have misread the message rather than
     that we owe more than we took. */
  const refundedMinor = Math.max(0, Math.min(input.refundedMinor, payment.amountMinor));

  await db
    .update(payments)
    .set({
      refundedMinor,
      refundedAt: input.refundedAt,
      status: refundedMinor >= payment.amountMinor ? "refunded" : "partially_refunded",
    })
    /* `raw_payload` deliberately keeps the ORIGINAL charge body. Overwriting it
       with the refund body would destroy the only record of what was taken in
       the first place; the refund body goes on the audit row instead. */
    .where(eq(payments.id, payment.id));

  await audit({
    /* Null, as it was before S13's actor split. A refund reaches this function
       from a provider webhook; the person who pressed refund did so in Stripe's
       dashboard and has no row in `user` or in `admin_users`. Naming the
       payment's student here would be worse than naming nobody, because it
       would read as the student having refunded themselves. */
    actor: null,
    action: "payment.refunded",
    entityType: "payment",
    entityId: payment.id,
    detail: {
      provider: input.provider,
      providerPaymentId: input.providerPaymentId,
      refundedMinor,
      chargedMinor: payment.amountMinor,
      refundedAt: input.refundedAt.toISOString(),
      payload: input.rawPayload,
    },
    request: "none",
  });

  return { ok: true, paymentId: payment.id };
}
