import "server-only";
import { desc, eq, sql } from "drizzle-orm";

import { latestSlipForOrder } from "@/lib/bank-transfer-queries";
import { isBookingReference } from "@/lib/booking/reference";
import { getDb } from "@/lib/db";
import {
  courses,
  orders,
  orderSessions,
  payments,
  type BankTransferSlip,
  type Order,
  type Payment,
} from "@/lib/db/schema";
import { categoryPaths, categoryTree } from "@/lib/subjects-queries";
import type { Currency, RegionId } from "@/lib/regions";

/**
 * Every read behind the student's "my orders" pages
 * (`src/app/account/orders/**`).
 *
 * A sibling to `subjects-queries.ts`, not a `booking/` module: an order has no
 * slot, no hold and no lesson session, so it does not belong beside the
 * gig-checkout files it otherwise looks like. `isBookingReference` is reused
 * for shape-checking here even though its own name is booking-specific,
 * because `orders.reference` is minted by the very same `bookingReference()`
 * and carries the identical `LL-` alphabet.
 */

export type OrderListItem = {
  reference: string;
  courseName: string;
  /** "CIMA > CIMA Level 1", or "" when the course (or its category) is gone. */
  categoryPath: string;
  hoursPurchased: number;
  status: Order["status"];
  region: RegionId;
  currency: Currency;
  amountMinor: number;
  createdAt: Date;
};

/**
 * `categoryPaths(await categoryTree())` deliberately reads the ADMIN tree
 * (which includes inactive rows), not `activeCategoryTree()` from
 * `courses-queries.ts`: a student's past order can point at a course whose
 * category has since been retired, and the breadcrumb on their own order
 * history must still resolve rather than going blank.
 */
async function pathsByCategoryId(): Promise<Map<string, string>> {
  return new Map(categoryPaths(await categoryTree()).map((p) => [p.id, p.path]));
}

export async function ordersForStudent(userId: string): Promise<OrderListItem[]> {
  const db = getDb();
  if (!db) return [];

  const rows = await db
    .select({
      reference: orders.reference,
      hoursPurchased: orders.hoursPurchased,
      status: orders.status,
      region: orders.region,
      currency: orders.currency,
      amountMinor: orders.amountMinor,
      createdAt: orders.createdAt,
      courseName: courses.name,
      categoryId: courses.categoryId,
    })
    .from(orders)
    .leftJoin(courses, eq(courses.id, orders.courseId))
    .where(eq(orders.studentId, userId))
    .orderBy(desc(orders.createdAt));

  const paths = await pathsByCategoryId();

  return rows.map((row) => ({
    reference: row.reference,
    courseName: row.courseName ?? "Course",
    categoryPath: row.categoryId ? (paths.get(row.categoryId) ?? "") : "",
    hoursPurchased: row.hoursPurchased,
    status: row.status,
    region: row.region,
    currency: row.currency,
    amountMinor: row.amountMinor,
    createdAt: row.createdAt,
  }));
}

export type OrderDetail = {
  order: Order;
  courseName: string;
  categoryPath: string;
  /** The payment that actually settled, ahead of any earlier failed attempt
      on the same order, matching `bookingByReference`'s own ordering. */
  payment: Payment | null;
  /** Only ever set for `paymentMethod === "bank_transfer"`; null (and never
      queried) for a Stripe order, which has no reason to touch this table. */
  slip: BankTransferSlip | null;
};

/**
 * One order, scoped to its owner. Answers null for a reference that does not
 * exist, is malformed, or belongs to somebody else - mirroring
 * `bookingByReference`'s discipline of never distinguishing "not yours" from
 * "does not exist", because a reference is short and quotable by design.
 */
export async function orderByReference(reference: string, userId: string): Promise<OrderDetail | null> {
  const db = getDb();
  if (!db || !isBookingReference(reference)) return null;

  const [row] = await db.select().from(orders).where(eq(orders.reference, reference)).limit(1);
  if (!row || row.studentId !== userId) return null;

  const [course] = row.courseId
    ? await db
        .select({ name: courses.name, categoryId: courses.categoryId })
        .from(courses)
        .where(eq(courses.id, row.courseId))
        .limit(1)
    : [];

  const paths = await pathsByCategoryId();

  const [payment] = await db
    .select()
    .from(payments)
    .where(eq(payments.orderRowId, row.id))
    .orderBy(sql`(${payments.status} = 'paid') desc`, desc(payments.createdAt))
    .limit(1);

  /* Skipped entirely on the Stripe path: a bank-transfer order is the only
     one that ever gets a row in bank_transfer_slips, so there is no reason
     to spend a query finding out that a card order has none. */
  const slip = row.paymentMethod === "bank_transfer" ? await latestSlipForOrder(row.id) : null;

  return {
    order: row,
    courseName: course?.name ?? "Course",
    categoryPath: course?.categoryId ? (paths.get(course.categoryId) ?? "") : "",
    payment: payment ?? null,
    slip,
  };
}

export type HoursSummary = {
  held: number;
  booked: number;
  completed: number;
  /** hoursPurchased minus (held + booked + completed), never negative. */
  available: number;
};

/**
 * How this order's purchased hours have been used up so far.
 *
 * A real aggregate over `order_sessions`, not a hardcoded stub: every count
 * reads 0 today because nothing writes `order_sessions` until S11, but the
 * query needs no rework once it does.
 */
export async function hoursSummaryForOrder(
  orderId: string,
  hoursPurchased: number,
): Promise<HoursSummary> {
  const db = getDb();
  if (!db) return { held: 0, booked: 0, completed: 0, available: hoursPurchased };

  const rows = await db
    .select({
      status: orderSessions.status,
      hours: sql<number>`coalesce(sum(${orderSessions.hours}),0)`,
    })
    .from(orderSessions)
    .where(eq(orderSessions.orderId, orderId))
    .groupBy(orderSessions.status);

  const byStatus = new Map(rows.map((row) => [row.status, Number(row.hours)]));
  const held = byStatus.get("held") ?? 0;
  const booked = byStatus.get("booked") ?? 0;
  const completed = byStatus.get("completed") ?? 0;

  return {
    held,
    booked,
    completed,
    available: Math.max(0, hoursPurchased - (held + booked + completed)),
  };
}
