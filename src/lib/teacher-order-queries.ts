import "server-only";
import { and, desc, eq, inArray } from "drizzle-orm";

import { isBookingReference } from "@/lib/booking/reference";
import { getDb } from "@/lib/db";
import {
  courses,
  orders,
  orderSessions,
  teacherProfiles,
  type Order,
  type OrderSession,
} from "@/lib/db/schema";
import { hoursSummaryForOrder, type HoursSummary } from "@/lib/order-queries";
import type { Currency } from "@/lib/regions";
import { categoryPaths, categoryTree } from "@/lib/subjects-queries";
import { isUuid } from "@/lib/teacher-queries";

/**
 * Every read behind a teacher's own `/teacher/orders/**` pages, plus the one
 * small student-scoped session list `/account/orders/[reference]` needs.
 *
 * Deliberately its own file (Build C's, per the S11 contract's file-ownership
 * table), not an addition to `order-queries.ts` (shared, read-only ground for
 * every S11 builder) and never an import from Build A's admin-only
 * `admin-scheduling-queries.ts` - a teacher or a student must never reach
 * into the unscoped admin reads.
 */

/**
 * `categoryPaths(await categoryTree())` deliberately reads the ADMIN tree,
 * exactly like `order-queries.ts`'s own private helper of the same shape: a
 * teacher's or a student's past order can point at a course whose category
 * has since been retired, and the breadcrumb here must still resolve.
 */
async function pathsByCategoryId(): Promise<Map<string, string>> {
  return new Map(categoryPaths(await categoryTree()).map((p) => [p.id, p.path]));
}

export type TeacherOrderListItem = {
  reference: string;
  courseName: string;
  categoryPath: string;
  hoursPurchased: number;
  status: Order["status"];
  currency: Currency;
  amountMinor: number;
  createdAt: Date;
};

/**
 * Every order this teacher has at least one `order_sessions` row against, any
 * status - a cancelled session still means the order belongs on this list,
 * the same way a cancelled booking still shows on a teacher's own schedule
 * elsewhere on this site.
 */
export async function ordersForTeacher(teacherProfileId: string): Promise<TeacherOrderListItem[]> {
  const db = getDb();
  if (!db || !isUuid(teacherProfileId)) return [];

  const idRows = await db
    .selectDistinct({ orderId: orderSessions.orderId })
    .from(orderSessions)
    .where(eq(orderSessions.teacherProfileId, teacherProfileId));

  const orderIds = idRows.map((row) => row.orderId);
  if (orderIds.length === 0) return [];

  const rows = await db
    .select({
      reference: orders.reference,
      hoursPurchased: orders.hoursPurchased,
      status: orders.status,
      currency: orders.currency,
      amountMinor: orders.amountMinor,
      createdAt: orders.createdAt,
      courseName: courses.name,
      categoryId: courses.categoryId,
    })
    .from(orders)
    .leftJoin(courses, eq(courses.id, orders.courseId))
    .where(inArray(orders.id, orderIds))
    .orderBy(desc(orders.createdAt));

  const paths = await pathsByCategoryId();

  return rows.map((row) => ({
    reference: row.reference,
    courseName: row.courseName ?? "Course",
    categoryPath: row.categoryId ? (paths.get(row.categoryId) ?? "") : "",
    hoursPurchased: row.hoursPurchased,
    status: row.status,
    currency: row.currency,
    amountMinor: row.amountMinor,
    createdAt: row.createdAt,
  }));
}

export type OrderSessionWithTeacher = OrderSession & { teacherName: string | null };

export type TeacherOrderDetail = {
  order: Order;
  courseName: string;
  categoryPath: string;
  hours: HoursSummary;
  sessions: OrderSessionWithTeacher[];
};

/**
 * The same full order-level detail a student and an admin see - course,
 * hours purchased, comment, the complete `HoursSummary` - scoped only by
 * "does this teacher have a session on this order", never narrowed to that
 * teacher's own slice of hours (per S11 contract §4's explicit requirement
 * that all three viewers see the same breakdown against the same total).
 *
 * Edge case, not silently assumed: if this order's sessions ever span more
 * than one teacher, this still returns every session on the order, including
 * ones scheduled against a teacher who is not the caller. That is the
 * client's own brief; no restriction against multi-teacher orders is built.
 */
export async function orderDetailForTeacher(
  reference: string,
  teacherProfileId: string,
): Promise<TeacherOrderDetail | null> {
  const db = getDb();
  if (!db || !isBookingReference(reference) || !isUuid(teacherProfileId)) return null;

  const [row] = await db.select().from(orders).where(eq(orders.reference, reference)).limit(1);
  if (!row) return null;

  const [own] = await db
    .select({ id: orderSessions.id })
    .from(orderSessions)
    .where(and(eq(orderSessions.orderId, row.id), eq(orderSessions.teacherProfileId, teacherProfileId)))
    .limit(1);
  if (!own) return null;

  const [course] = row.courseId
    ? await db
        .select({ name: courses.name, categoryId: courses.categoryId })
        .from(courses)
        .where(eq(courses.id, row.courseId))
        .limit(1)
    : [];

  const paths = await pathsByCategoryId();
  const hours = await hoursSummaryForOrder(row.id, row.hoursPurchased);

  const sessionRows = await db
    .select({ session: orderSessions, teacherName: teacherProfiles.displayName })
    .from(orderSessions)
    .leftJoin(teacherProfiles, eq(teacherProfiles.id, orderSessions.teacherProfileId))
    .where(eq(orderSessions.orderId, row.id))
    .orderBy(desc(orderSessions.startsAt));

  return {
    order: row,
    courseName: course?.name ?? "Course",
    categoryPath: course?.categoryId ? (paths.get(course.categoryId) ?? "") : "",
    hours,
    sessions: sessionRows.map((r) => ({ ...r.session, teacherName: r.teacherName })),
  };
}

/**
 * The student-scoped session list `/account/orders/[reference]` needs -
 * every `order_sessions` row for one order the caller actually owns, with
 * the teacher's name for display. Scoped by student id rather than trusting
 * the caller's order id alone, the same discipline `orderByReference` (in
 * `order-queries.ts`, untouched by this function) already holds.
 */
export async function orderSessionsForStudent(
  orderId: string,
  studentId: string,
): Promise<OrderSessionWithTeacher[]> {
  const db = getDb();
  if (!db || !isUuid(orderId)) return [];

  const [owns] = await db
    .select({ id: orders.id })
    .from(orders)
    .where(and(eq(orders.id, orderId), eq(orders.studentId, studentId)))
    .limit(1);
  if (!owns) return [];

  const rows = await db
    .select({ session: orderSessions, teacherName: teacherProfiles.displayName })
    .from(orderSessions)
    .leftJoin(teacherProfiles, eq(teacherProfiles.id, orderSessions.teacherProfileId))
    .where(eq(orderSessions.orderId, orderId))
    .orderBy(desc(orderSessions.startsAt));

  return rows.map((r) => ({ ...r.session, teacherName: r.teacherName }));
}
