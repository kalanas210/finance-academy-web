import "server-only";
import { and, desc, eq, gte, lt, sql } from "drizzle-orm";

import {
  type TeacherAvailabilityConfig,
  availabilityFor,
} from "@/lib/availability-queries";
import { isBookingReference } from "@/lib/booking/reference";
import type { BusyInterval } from "@/lib/booking/slots";
import { getDb } from "@/lib/db";
import {
  courses,
  orders,
  orderSessions,
  teacherProfiles,
  user as userTable,
  type Order,
  type OrderSession,
} from "@/lib/db/schema";
import { hoursSummaryForOrder, type HoursSummary } from "@/lib/order-queries";
import { isUuid } from "@/lib/teacher-queries";
import type { Currency } from "@/lib/regions";

/**
 * Every read behind `/admin/orders` and `/admin/orders/[reference]`.
 *
 * A sibling to `order-queries.ts`, not an addition to it: that file is
 * shared, read-only ground for every S11 builder (see the S11 contract's
 * file-ownership table), and this is the admin-only, unscoped equivalent of
 * a few of its reads plus the calendar overlay a scheduler screen needs.
 * `order-queries.ts` itself is imported here, never edited.
 */

export type SchedulingQueueRow = {
  orderId: string;
  reference: string;
  courseName: string;
  courseId: string;
  studentName: string | null;
  studentEmail: string | null;
  amountMinor: number;
  currency: Currency;
  status: Order["status"];
  hoursPurchased: number;
  /** 0 for a `pending_slip_review` row - there is nothing to schedule until
      the slip is decided at `/admin/payments/transfers/[id]`. */
  availableHours: number;
  createdAt: Date;
};

/**
 * How many `order_sessions` are booked and start within the next 7 days.
 *
 * The dashboard's "Upcoming sessions" tile (S12, replacing the Whereby-era
 * `lessons/admin-queries.ts`'s `upcomingSessionsCount`, which counted
 * `lesson_sessions` rows a gig-checkout booking created). `booked` only:
 * a `held` row is a hold nobody has confirmed yet, and counting it here would
 * tell an admin more lessons are locked in than actually are.
 */
export async function upcomingOrderSessionsCount(): Promise<number> {
  const db = getDb();
  if (!db) return 0;

  const [row] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(orderSessions)
    .where(
      sql`${orderSessions.status} = 'booked' and ${orderSessions.startsAt} between now() and now() + interval '7 days'`,
    );

  return row?.count ?? 0;
}

/**
 * The admin scheduling queue: every paid order with hours still to assign,
 * plus every bank-transfer order still waiting on a slip decision - linked
 * out to the existing transfer-review screen rather than rebuilt here.
 */
export async function ordersNeedingScheduling(): Promise<SchedulingQueueRow[]> {
  const db = getDb();
  if (!db) return [];

  const rows = await db
    .select({
      orderId: orders.id,
      reference: orders.reference,
      courseName: courses.name,
      courseId: orders.courseId,
      studentName: userTable.name,
      studentEmail: userTable.email,
      amountMinor: orders.amountMinor,
      currency: orders.currency,
      status: orders.status,
      hoursPurchased: orders.hoursPurchased,
      createdAt: orders.createdAt,
    })
    .from(orders)
    .leftJoin(courses, eq(courses.id, orders.courseId))
    .leftJoin(userTable, eq(userTable.id, orders.studentId))
    .where(sql`${orders.status} in ('paid', 'pending_slip_review')`)
    .orderBy(orders.createdAt);

  const out: SchedulingQueueRow[] = [];
  for (const row of rows) {
    const base = {
      orderId: row.orderId,
      reference: row.reference,
      courseName: row.courseName ?? "Course",
      courseId: row.courseId,
      studentName: row.studentName,
      studentEmail: row.studentEmail,
      amountMinor: row.amountMinor,
      currency: row.currency,
      status: row.status,
      hoursPurchased: row.hoursPurchased,
      createdAt: row.createdAt,
    };

    if (row.status === "pending_slip_review") {
      out.push({ ...base, availableHours: 0 });
      continue;
    }

    /* One extra query per paid order. The queue is an admin operational
       screen, not a public listing, and the same per-row shape is already
       how `transferDetail` and `orderByReference` read - a batched aggregate
       would save little and cost the "reuse the one existing definition of
       available hours" property this file exists to keep. */
    const hours = await hoursSummaryForOrder(row.orderId, row.hoursPurchased);
    if (hours.available > 0) out.push({ ...base, availableHours: hours.available });
  }

  return out;
}

export type AdminOrderDetail = {
  order: Order;
  courseName: string;
  courseId: string;
  studentName: string | null;
  studentEmail: string | null;
  hours: HoursSummary;
};

/**
 * The unscoped (no `studentId` filter) admin equivalent of
 * `orderByReference`. An admin may open any order, not only their own.
 */
export async function adminOrderByReference(reference: string): Promise<AdminOrderDetail | null> {
  const db = getDb();
  if (!db || !isBookingReference(reference)) return null;

  const [row] = await db.select().from(orders).where(eq(orders.reference, reference)).limit(1);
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

  const hours = await hoursSummaryForOrder(row.id, row.hoursPurchased);

  return {
    order: row,
    courseName: course?.name ?? "Course",
    courseId: row.courseId,
    studentName: student?.name ?? null,
    studentEmail: student?.email ?? null,
    hours,
  };
}

export type OrderSessionRow = OrderSession & { teacherName: string | null };

/** Every `order_sessions` row for one order, any status, newest start first,
    for the detail page's session list. */
export async function orderSessionsForOrder(orderId: string): Promise<OrderSessionRow[]> {
  const db = getDb();
  if (!db || !isUuid(orderId)) return [];

  const rows = await db
    .select({ session: orderSessions, teacherName: teacherProfiles.displayName })
    .from(orderSessions)
    .leftJoin(teacherProfiles, eq(teacherProfiles.id, orderSessions.teacherProfileId))
    .where(eq(orderSessions.orderId, orderId))
    .orderBy(desc(orderSessions.startsAt));

  return rows.map((row) => ({ ...row.session, teacherName: row.teacherName }));
}

export type TeacherCalendarWindow = {
  profile: TeacherAvailabilityConfig["profile"];
  policy: TeacherAvailabilityConfig["policy"];
  rules: TeacherAvailabilityConfig["rules"];
  exceptions: TeacherAvailabilityConfig["exceptions"];
  /** [start, end) UTC intervals already held or booked against this teacher,
      read straight off `order_sessions` - a new, independent query, not
      `busyIntervals` from `booking/holds.ts`. That module is untouched by
      this session (deferred to S12 with the rest of the group/one-to-one
      booking flow); an order-session-sourced busy interval has no
      `booking_holds` row to read. */
  busy: BusyInterval[];
};

/**
 * `availabilityFor` (teacher-level, gig-independent, unmodified since S4)
 * overlaid with this teacher's `order_sessions` occupancy in the window.
 */
export async function teacherCalendarWindow(
  teacherProfileId: string,
  from: Date,
  to: Date,
): Promise<TeacherCalendarWindow | null> {
  const db = getDb();
  if (!db || !isUuid(teacherProfileId)) return null;

  const dayKey = (d: Date) => d.toISOString().slice(0, 10);
  const config = await availabilityFor(teacherProfileId, {
    from: dayKey(from),
    to: dayKey(to),
  });
  if (!config) return null;

  const rows = await db
    .select({ startsAt: orderSessions.startsAt, endsAt: orderSessions.endsAt })
    .from(orderSessions)
    .where(
      and(
        eq(orderSessions.teacherProfileId, teacherProfileId),
        sql`${orderSessions.status} in ('held', 'booked')`,
        lt(orderSessions.startsAt, to),
        gte(orderSessions.endsAt, from),
      ),
    );

  return {
    profile: config.profile,
    policy: config.policy,
    rules: config.rules,
    exceptions: config.exceptions,
    busy: rows.map((row) => ({ start: row.startsAt, end: row.endsAt })),
  };
}
