import "server-only";
import { and, asc, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  bankTransferSlips,
  courses,
  orders,
  user as userTable,
  type BankTransferSlip,
  type Order,
} from "@/lib/db/schema";
import { isUuid } from "@/lib/teacher-queries";
import type { Currency } from "@/lib/regions";

/**
 * Every read behind the admin's bank-transfer approval queue and the slip
 * viewer route. A sibling to `order-queries.ts`, not a `booking/` module,
 * for the same reason that file gives for itself: an order has no slot, no
 * hold and no lesson session.
 */

/** No ownership check - callers authorise first. Used by `transferDetail`
    below and by the additive edit to `order-queries.ts`'s `orderByReference`. */
export async function latestSlipForOrder(orderId: string): Promise<BankTransferSlip | null> {
  const db = getDb();
  if (!db || !isUuid(orderId)) return null;

  const [row] = await db
    .select()
    .from(bankTransferSlips)
    .where(eq(bankTransferSlips.orderId, orderId))
    .limit(1);

  return row ?? null;
}

export type TransferQueueRow = {
  orderId: string;
  reference: string;
  courseName: string;
  studentName: string | null;
  studentEmail: string | null;
  amountMinor: number;
  currency: Currency;
  status: Order["status"];
  /** When the slip currently on file was uploaded (or re-uploaded). */
  submittedAt: Date;
};

function rowsToQueue(
  rows: {
    orderId: string;
    reference: string;
    courseName: string | null;
    studentName: string | null;
    studentEmail: string | null;
    amountMinor: number;
    currency: Currency;
    status: Order["status"];
    submittedAt: Date;
  }[],
): TransferQueueRow[] {
  return rows.map((row) => ({
    orderId: row.orderId,
    reference: row.reference,
    courseName: row.courseName ?? "Course",
    studentName: row.studentName,
    studentEmail: row.studentEmail,
    amountMinor: row.amountMinor,
    currency: row.currency,
    status: row.status,
    submittedAt: row.submittedAt,
  }));
}

export type TransferFilter = "pending" | "approved" | "rejected" | "all";

const STATUS_FOR_FILTER: Record<Exclude<TransferFilter, "all">, Order["status"]> = {
  pending: "pending_slip_review",
  approved: "paid",
  rejected: "slip_rejected",
};

/**
 * The bank-transfer queue, filtered by the admin's chosen view.
 *
 * This is the small generalisation the admin page's own
 * Pending/Approved/Rejected/All filter row needs, in place of the single
 * `pendingTransfersQueue()` BUILD-PLAYBOOK-V2.md's S10 contract names, since
 * "paid" alone is not "this bank transfer was approved" - plenty of `paid`
 * orders got there through Stripe, so every query here filters on
 * `payment_method = 'bank_transfer'` first and the status second.
 * `transfersQueue("pending")` covers the contract's own case exactly, so
 * there is no separate `pendingTransfersQueue` export left to call.
 */
export async function transfersQueue(filter: TransferFilter = "pending"): Promise<TransferQueueRow[]> {
  const db = getDb();
  if (!db) return [];

  const conditions = [eq(orders.paymentMethod, "bank_transfer")];
  if (filter !== "all") conditions.push(eq(orders.status, STATUS_FOR_FILTER[filter]));

  const rows = await db
    .select({
      orderId: orders.id,
      reference: orders.reference,
      courseName: courses.name,
      studentName: userTable.name,
      studentEmail: userTable.email,
      amountMinor: orders.amountMinor,
      currency: orders.currency,
      status: orders.status,
      submittedAt: bankTransferSlips.updatedAt,
    })
    .from(orders)
    .innerJoin(bankTransferSlips, eq(bankTransferSlips.orderId, orders.id))
    .leftJoin(courses, eq(courses.id, orders.courseId))
    .leftJoin(userTable, eq(userTable.id, orders.studentId))
    .where(and(...conditions))
    .orderBy(asc(bankTransferSlips.updatedAt));

  return rowsToQueue(rows);
}

export async function pendingTransfersCount(): Promise<number> {
  const db = getDb();
  if (!db) return 0;

  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(orders)
    .where(and(eq(orders.paymentMethod, "bank_transfer"), eq(orders.status, "pending_slip_review")));

  return row?.n ?? 0;
}

export type TransferDetail = {
  order: Order;
  courseName: string;
  studentName: string | null;
  studentEmail: string | null;
  slip: BankTransferSlip | null;
};

/** The full admin-detail read behind `/admin/payments/transfers/[id]`. */
export async function transferDetail(orderId: string): Promise<TransferDetail | null> {
  const db = getDb();
  if (!db || !isUuid(orderId)) return null;

  const [row] = await db.select().from(orders).where(eq(orders.id, orderId)).limit(1);
  if (!row) return null;

  const [course] = row.courseId
    ? await db.select({ name: courses.name }).from(courses).where(eq(courses.id, row.courseId)).limit(1)
    : [];

  const [student] = row.studentId
    ? await db
        .select({ name: userTable.name, email: userTable.email })
        .from(userTable)
        .where(eq(userTable.id, row.studentId))
        .limit(1)
    : [];

  const slip = await latestSlipForOrder(orderId);

  return {
    order: row,
    courseName: course?.name ?? "Course",
    studentName: student?.name ?? null,
    studentEmail: student?.email ?? null,
    slip,
  };
}

/** Behind `GET /api/bank-transfer-slips/[id]`: the slip, plus the two facts
    the route needs to decide who may view it, without handing back the
    whole order row. */
export async function slipById(
  id: string,
): Promise<{ slip: BankTransferSlip; orderId: string; studentId: string | null } | null> {
  const db = getDb();
  if (!db || !isUuid(id)) return null;

  const [row] = await db
    .select({ slip: bankTransferSlips, studentId: orders.studentId })
    .from(bankTransferSlips)
    .innerJoin(orders, eq(orders.id, bankTransferSlips.orderId))
    .where(eq(bankTransferSlips.id, id))
    .limit(1);

  if (!row) return null;
  return { slip: row.slip, orderId: row.slip.orderId, studentId: row.studentId };
}
