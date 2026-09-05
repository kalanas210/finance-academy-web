import "server-only";
import { and, desc, eq, sql } from "drizzle-orm";

import { DISPUTE_WINDOW_MS } from "@/lib/booking/order-fulfil";
import type { DbOrTx } from "@/lib/db";
import { ledgerEntries, orders, orderSessions, payments } from "@/lib/db/schema";
import { splitCommission } from "@/lib/money";

/**
 * The ledger write path for an `order_sessions` row.
 *
 * `fulfilPayment` (the gig/booking writer, retired in S12 along with
 * `bookings`/`gigs`) used to be the only writer of a ledger row; this is its
 * order-session counterpart and, since S12, the only one left.
 * `admin-scheduling-actions.ts`'s `scheduleOrderSessionAction` calls
 * `createLedgerEntryForOrderSession` inside the same transaction as the
 * `order_sessions` insert, and `cancelOrderSessionAction` calls
 * `compensateCancelledOrderSession` inside the same transaction as the
 * cancellation update. Neither the pro-ration math nor the remainder rule is
 * duplicated anywhere else; a caller that needs a ledger row for an order
 * session imports this file rather than re-deriving the arithmetic.
 */

/** `numeric(6,2)` hours travel through Drizzle as JS numbers (doubles), so a
    sum that should land exactly on `hoursPurchased` can arrive a few
    thousandths off. */
const HOURS_EPSILON = 0.005;

/**
 * This session's pro-rated share of the order, rounded, with the 20%
 * commission split applied to that share.
 *
 * Every session **except the last one scheduled against the order** gets its
 * gross this way: `splitCommission(grossMinor)` run once per row, never a
 * second time.
 */
function proratedShare(order: { amountMinor: number; hoursPurchased: number }, hours: number) {
  const grossMinor = Math.round((order.amountMinor * hours) / order.hoursPurchased);
  return splitCommission(grossMinor);
}

/**
 * The order's own settled payment row, if one exists.
 *
 * Preferring `status = 'paid'` then newest is the exact ordering
 * `orderByReference` already uses (`order-queries.ts`), copied rather than
 * imported since that file is read-only shared ground this session. Returns
 * null for a bank-transfer order, which never gets a `payments` row at all
 * (`orders.status` alone is that order's payment record, per S10) - that is
 * the ONLY case `paymentId` is left null; every Stripe or simulated order has
 * exactly one such row.
 */
async function settledPaymentIdFor(tx: DbOrTx, orderId: string): Promise<string | null> {
  const [row] = await tx
    .select({ id: payments.id })
    .from(payments)
    .where(eq(payments.orderRowId, orderId))
    .orderBy(sql`(${payments.status} = 'paid') desc`, desc(payments.createdAt))
    .limit(1);
  return row?.id ?? null;
}

export async function createLedgerEntryForOrderSession(
  tx: DbOrTx,
  orderSessionId: string,
): Promise<void> {
  const [session] = await tx
    .select()
    .from(orderSessions)
    .where(eq(orderSessions.id, orderSessionId))
    .limit(1);
  if (!session) {
    throw new Error(`createLedgerEntryForOrderSession: order session ${orderSessionId} not found`);
  }

  const [order] = await tx.select().from(orders).where(eq(orders.id, session.orderId)).limit(1);
  if (!order) {
    throw new Error(
      `createLedgerEntryForOrderSession: order ${session.orderId} not found for session ${orderSessionId}`,
    );
  }

  const paymentId = await settledPaymentIdFor(tx, order.id);

  /* Is the row we are about to write the last one this order will ever need?
     The order_sessions insert this ledger row belongs to has already
     committed inside the caller's transaction (it must have, to have an id
     to call this with), so this sum already includes it. */
  const [{ total }] = await tx
    .select({ total: sql<string>`coalesce(sum(${orderSessions.hours}), 0)` })
    .from(orderSessions)
    .where(
      and(
        eq(orderSessions.orderId, order.id),
        sql`${orderSessions.status} in ('booked','completed')`,
      ),
    );
  const scheduledHours = Number(total);
  const isLastSession = Math.abs(scheduledHours - Number(order.hoursPurchased)) < HOURS_EPSILON;

  let grossMinor: number;
  let commissionMinor: number;
  let netMinor: number;

  if (isLastSession) {
    /* The remainder rule. Every number the order will ever carry has to sum
       to `order.amountMinor` and its 20/80 split exactly, and independent
       roundings across several `splitCommission` calls cannot promise that.
       So the last row is not `splitCommission` run again on an already-
       adjusted gross - all three of its columns are the order-level target
       minus whatever this order's OTHER ledger rows (booking and any
       compensating refund) already carry, which is what makes the running
       total land exactly on the target regardless of how many sessions or
       cancellations came before it. */
    const target = splitCommission(order.amountMinor);

    const priorRows = await tx
      .select({
        grossMinor: ledgerEntries.grossMinor,
        commissionMinor: ledgerEntries.commissionMinor,
        netMinor: ledgerEntries.netMinor,
      })
      .from(ledgerEntries)
      .innerJoin(orderSessions, eq(orderSessions.id, ledgerEntries.orderSessionId))
      .where(eq(orderSessions.orderId, order.id));

    let alreadyGross = 0;
    let alreadyCommission = 0;
    let alreadyNet = 0;
    for (const row of priorRows) {
      alreadyGross += row.grossMinor;
      alreadyCommission += row.commissionMinor;
      alreadyNet += row.netMinor;
    }

    grossMinor = order.amountMinor - alreadyGross;
    commissionMinor = target.commissionMinor - alreadyCommission;
    netMinor = target.netMinor - alreadyNet;
  } else {
    const share = proratedShare(order, Number(session.hours));
    grossMinor = share.grossMinor;
    commissionMinor = share.commissionMinor;
    netMinor = share.netMinor;
  }

  await tx.insert(ledgerEntries).values({
    orderSessionId: session.id,
    paymentId,
    teacherProfileId: session.teacherProfileId,
    type: "booking",
    grossMinor,
    commissionMinor,
    netMinor,
    currency: order.currency,
    availableAt: new Date(session.startsAt.getTime() + DISPUTE_WINDOW_MS),
  });
}

/**
 * The compensating row for a cancelled order session.
 *
 * Mirrors `booking-actions.ts`'s cancellation pattern conceptually (read for
 * the shape, not imported - that file is on the S12-deferred list): a second,
 * `type: "refund"` row with all three money figures negated, never a mutation
 * of the original. `orderSessionId` is set on the compensating row too, so a
 * payout query joining on it (once `payouts.ts` is fixed to do so) sees the
 * cancellation's effect against the same session.
 *
 * A no-op when the session never got a ledger row in the first place (there
 * is nothing to compensate), which cannot happen through
 * `scheduleOrderSessionAction` today but is checked rather than assumed.
 */
export async function compensateCancelledOrderSession(
  tx: DbOrTx,
  orderSessionId: string,
): Promise<void> {
  const [original] = await tx
    .select()
    .from(ledgerEntries)
    .where(
      and(eq(ledgerEntries.orderSessionId, orderSessionId), eq(ledgerEntries.type, "booking")),
    )
    .orderBy(ledgerEntries.createdAt)
    .limit(1);

  if (!original) return;

  await tx.insert(ledgerEntries).values({
    orderSessionId,
    paymentId: original.paymentId,
    teacherProfileId: original.teacherProfileId,
    type: "refund",
    grossMinor: -original.grossMinor,
    commissionMinor: -original.commissionMinor,
    netMinor: -original.netMinor,
    currency: original.currency,
    note: "Order session cancelled by admin",
  });
}
