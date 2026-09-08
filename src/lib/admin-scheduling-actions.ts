"use server";

import { revalidatePath } from "next/cache";
import { and, eq, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { teacherCalendarWindow } from "@/lib/admin-scheduling-queries";
import { isSlotBookable } from "@/lib/booking/slots";
import { cancelOrderSessionEvent, createOrderSessionEvent } from "@/lib/calendar/google";
import { requireDb, type DbOrTx } from "@/lib/db";
import { courses, orders, orderSessions, teacherProfiles, user as userTable, type Order } from "@/lib/db/schema";
import { sendOrderSessionScheduledEmails } from "@/lib/email";
import { hoursSummaryForOrder } from "@/lib/order-queries";
import { compensateCancelledOrderSession, createLedgerEntryForOrderSession } from "@/lib/ledger/order-session-ledger";
import { requireAdmin } from "@/lib/admin-session";
import { isUuid } from "@/lib/teacher-queries";
import { teachersForCourse } from "@/lib/teacher-subjects-queries";

/**
 * Everything that writes an `order_sessions` row: the admin scheduler and its
 * cancellation. `requireAdmin("/admin/orders")` is the literal first line of
 * every export, matching `subjects-actions.ts`'s S8 discipline. Neither
 * touches `booking-actions.ts`/`booking-queries.ts`, `booking/holds.ts` or
 * anything else on the S11 contract's non-goals list - a scheduled order
 * session is a brand-new write path against a brand-new table.
 */

export type ActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  ok?: string;
};

/**
 * Thrown from inside a `db.transaction` callback to abort with a specific
 * field/form error rather than a 500, and caught once in the outer
 * try/catch. Throwing (rather than returning early) is what rolls the
 * transaction back - a validation failure discovered after the advisory
 * lock is held must never leave a half-applied write behind.
 */
class SchedulingAbort extends Error {
  constructor(public readonly state: ActionState) {
    super("scheduling-aborted");
  }
}

function field(form: FormData, name: string, max = 500) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** `numeric(6,2)` hours travel through Drizzle as JS numbers, so an exact
    equality check against "everything available" is too strict. */
const HOURS_EPSILON = 0.005;

/**
 * Two advisory locks, both taken inside the write transaction before any
 * re-check runs, so two concurrent admin submissions can never both read
 * "this is fine" and both write:
 *
 * - the TEACHER lock guards the overlap check below: the double-booking
 *   guard on `order_sessions` is a partial unique index on the exact
 *   `(teacherProfileId, startsAt)` instant, which stops two sessions
 *   colliding on the same start time but does nothing to stop two sessions
 *   with *different* start times whose windows overlap. That overlap check
 *   (`isSlotBookable` against this teacher's busy intervals) has to run
 *   against a result nobody else can invalidate before this transaction
 *   commits, which a unique index alone cannot express.
 * - the ORDER lock guards the hours-available re-check and the ledger's own
 *   "is this the last session" detection (`createLedgerEntryForOrderSession`,
 *   which sums `order_sessions.hours` for this order inside the SAME
 *   transaction): two concurrent schedules against the same order, at
 *   different non-colliding times, could otherwise both read the same
 *   "hours still available" snapshot and both independently conclude they
 *   are the order's last session.
 *
 * `cancelOrderSessionAction` takes only the ORDER lock (never the teacher
 * lock), and this function always takes the teacher lock before the order
 * lock - a fixed acquisition order that makes a deadlock between these two
 * actions impossible: cancellation can never be the transaction holding the
 * order lock while also waiting on a teacher lock, so there is no cycle for
 * two transactions to deadlock on.
 */
async function lockTeacherForScheduling(tx: DbOrTx, teacherProfileId: string) {
  const key = `order-session-teacher:${teacherProfileId}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`);
}

async function lockOrderForScheduling(tx: DbOrTx, orderId: string) {
  const key = `order-session-order:${orderId}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`);
}

/**
 * `scheduleOrderSessionAction` inserts directly at `status: "booked"`,
 * skipping a separate tentative "held" step (the S11 contract's OQ3 default,
 * stated explicitly rather than silently assumed). `"held"` stays a defined,
 * reachable enum value - a later session could add a two-step hold/confirm
 * flow against it - but nothing in this session's UI ever produces one.
 */
export async function scheduleOrderSessionAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin("/admin/orders");
  const db = requireDb();

  const orderId = field(form, "orderId", 40);
  const reference = field(form, "reference", 20);
  const teacherProfileId = field(form, "teacherProfileId", 40);
  const startsAtRaw = field(form, "startsAt", 40);
  const hoursRaw = field(form, "hours", 20);

  if (!isUuid(orderId) || !isUuid(teacherProfileId)) {
    return { error: "That order or teacher no longer exists." };
  }

  const hours = Number(hoursRaw);
  if (!Number.isFinite(hours) || hours <= 0) {
    return { fieldErrors: { hours: "Enter how many hours this session covers." } };
  }

  const startsAt = new Date(startsAtRaw);
  if (Number.isNaN(startsAt.getTime())) {
    return { error: "That time slot is no longer valid. Pick another." };
  }

  const durationMinutes = Math.round(hours * 60);
  const endsAt = new Date(startsAt.getTime() + durationMinutes * 60_000);

  /* Everything the confirmation emails need after commit - populated inside
     the transaction below, read only after it succeeds. */
  let order!: Order;
  let teacherTimezone!: string;

  let newSessionId: string;
  try {
    newSessionId = await db.transaction(async (tx) => {
      /* Locks first, before any re-check runs - see the comment on the two
         lock helpers above for why the order matters and why this is safe
         from deadlock against `cancelOrderSessionAction`. */
      await lockTeacherForScheduling(tx, teacherProfileId);
      await lockOrderForScheduling(tx, orderId);

      /* Re-read the order server-side, now that the lock is held. The hours
         available on it are never trusted from the form - a stale page, or a
         second admin scheduling against the same order at the same time,
         must not be able to over-commit it. */
      const [freshOrder] = await tx.select().from(orders).where(eq(orders.id, orderId)).limit(1);
      if (!freshOrder) throw new SchedulingAbort({ error: "That order no longer exists." });
      if (freshOrder.status !== "paid") {
        throw new SchedulingAbort({ error: "This order is not ready to schedule (it is not marked paid)." });
      }

      /* Defence in depth, not a security boundary (the actor is already a
         trusted admin): refuse a teacher who was never assigned this
         order's course, so a tampered hidden field cannot schedule the
         wrong teacher against it. */
      if (freshOrder.courseId) {
        const eligible = await teachersForCourse(freshOrder.courseId);
        if (!eligible.some((t) => t.teacherProfileId === teacherProfileId)) {
          throw new SchedulingAbort({ error: "That teacher does not teach this order's course." });
        }
      }

      const summary = await hoursSummaryForOrder(freshOrder.id, freshOrder.hoursPurchased);
      if (hours > summary.available + HOURS_EPSILON) {
        throw new SchedulingAbort({
          fieldErrors: {
            hours: `Only ${summary.available} hour${summary.available === 1 ? "" : "s"} are left on this order.`,
          },
        });
      }

      /* Re-validate the picked window against the teacher's own availability
         and current `order_sessions` occupancy, re-read fresh (now inside
         the lock) rather than trusting whatever the page rendered a moment
         ago - the exact re-validation discipline `checkout.ts`'s
         startCheckout already holds itself to for the one-to-one grid.
         `teacherCalendarWindow` is the one definition of this overlay
         (`admin-scheduling-queries.ts`); it is called here rather than a
         second, hand-rolled busy query. */
      const now = new Date();
      const windowFrom = new Date(Math.min(now.getTime(), startsAt.getTime()) - 24 * 60 * 60 * 1000);
      const windowTo = new Date(endsAt.getTime() + 24 * 60 * 60 * 1000);

      const calendar = await teacherCalendarWindow(teacherProfileId, windowFrom, windowTo);
      if (!calendar) throw new SchedulingAbort({ error: "That teacher's availability could not be read." });

      const bookable = isSlotBookable({
        teacherTimezone: calendar.profile.timezone,
        studentTimezone: calendar.profile.timezone,
        rules: calendar.rules,
        exceptions: calendar.exceptions,
        busy: calendar.busy,
        durationMinutes,
        policy: calendar.policy,
        now,
        startISO: startsAt.toISOString(),
      });

      if (!bookable) {
        throw new SchedulingAbort({ error: "That time is no longer free - pick another." });
      }

      const [inserted] = await tx
        .insert(orderSessions)
        .values({
          orderId: freshOrder.id,
          teacherProfileId,
          status: "booked",
          hours,
          startsAt,
          endsAt,
          timezone: calendar.profile.timezone,
          createdBy: admin.id,
        })
        .returning({ id: orderSessions.id });

      /* Ledger retiming lives entirely in order-session-ledger.ts. This is
         the one deliberate cross-import the S11 contract calls for: the
         pro-ration and remainder math is written once, there, not
         duplicated here. Reading `order_sessions` for the "is this the
         last session" sum happens inside this same transaction, and the
         order lock held above is what keeps that sum honest against a
         second concurrent schedule on this order. */
      await createLedgerEntryForOrderSession(tx, inserted.id);

      await audit({
        actor: { kind: "admin", id: admin.id },
        action: "order_session.scheduled",
        entityType: "order_session",
        entityId: inserted.id,
        detail: {
          orderId: freshOrder.id,
          orderReference: freshOrder.reference,
          teacherProfileId,
          startsAt: startsAt.toISOString(),
          endsAt: endsAt.toISOString(),
          hours,
        },
        db: tx,
      });

      order = freshOrder;
      teacherTimezone = calendar.profile.timezone;

      return inserted.id;
    });
  } catch (error) {
    if (error instanceof SchedulingAbort) return error.state;

    /* postgres.js puts the SQLSTATE on the error object. 23505 is
       unique_violation - the exact shape `order-checkout.ts`, `holds.ts`,
       `bank-transfer-order.ts` and `payouts.ts` already each carry their own
       copy of, rather than sharing an export for three lines. No retry: a
       double-booked instant just picked is a different decision to make, not
       a transient failure to paper over. The advisory locks above make this
       branch reachable only for an instant collision from OUTSIDE this admin
       scheduler's own write path (there is none today), not from a race
       between two calls to this action - those are now serialised. */
    const isUniqueViolation =
      typeof error === "object" &&
      error !== null &&
      "code" in error &&
      (error as { code?: unknown }).code === "23505";

    if (isUniqueViolation) {
      return { error: "That time is no longer free - pick another." };
    }
    throw error;
  }

  /* Google Calendar/Meet, after commit and before the confirmation emails so
     a real Meet link can ride along in them - the same post-commit,
     network-IO-outside-the-transaction discipline `ensureLessonRoom`
     established for Whereby (S5). Never throws: a Calendar hiccup must not
     undo a session that is already correctly booked and ledgered, it only
     means this session has no Meet link yet (the admin settings screen shows
     "not connected" and nothing here treats that as an error). */
  const calendarEvent = await createOrderSessionEvent(newSessionId);
  const meetLink = calendarEvent.status === "ready" ? calendarEvent.googleMeetLink : null;

  /* Everything the confirmation emails need, read once after commit. A
     failure here must not undo a session that is already correctly booked
     and ledgered - it only means nobody was told, which is logged and
     survivable, never thrown back at the admin as a failed schedule. */
  try {
    const [course] = order.courseId
      ? await db.select({ name: courses.name }).from(courses).where(eq(courses.id, order.courseId)).limit(1)
      : [];
    const [student] = order.studentId
      ? await db
          .select({ name: userTable.name, email: userTable.email })
          .from(userTable)
          .where(eq(userTable.id, order.studentId))
          .limit(1)
      : [];
    const [teacher] = await db
      .select({ name: teacherProfiles.displayName, userId: teacherProfiles.userId })
      .from(teacherProfiles)
      .where(eq(teacherProfiles.id, teacherProfileId))
      .limit(1);
    const [teacherUser] = teacher
      ? await db.select({ email: userTable.email }).from(userTable).where(eq(userTable.id, teacher.userId)).limit(1)
      : [];

    if (student?.email && teacher && teacherUser?.email) {
      await sendOrderSessionScheduledEmails({
        reference: order.reference,
        courseName: course?.name ?? "Course",
        hours,
        startsAt,
        timezone: teacherTimezone,
        studentName: student.name ?? "there",
        studentEmail: student.email,
        teacherName: teacher.name,
        teacherEmail: teacherUser.email,
        meetLink,
      });
    }

    await db
      .update(orderSessions)
      .set({ notifiedStudentAt: new Date(), notifiedTeacherAt: new Date() })
      .where(eq(orderSessions.id, newSessionId));
  } catch (error) {
    console.error("[admin-scheduling] failed to notify after scheduling", newSessionId, error);
  }

  revalidatePath(`/admin/orders/${reference}`);
  revalidatePath("/admin/orders");
  return { ok: "Session scheduled." };
}

/**
 * Cancels one `order_sessions` row and writes its compensating ledger row in
 * the same transaction - the guarded-update-then-inspect-the-result
 * discipline `bank-transfer-actions.ts`'s `decideSlipAction` and
 * `reports.ts`'s transitions already hold themselves to.
 *
 * Takes the same ORDER advisory lock `scheduleOrderSessionAction` takes
 * (never the teacher lock - see that function's lock comment for why this
 * pairing cannot deadlock), so a cancellation can never interleave with a
 * concurrent schedule attempt's "hours available" or "is this the last
 * session" reads for the same order.
 */
export async function cancelOrderSessionAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin("/admin/orders");
  const db = requireDb();

  const orderSessionId = field(form, "orderSessionId", 40);
  const reference = field(form, "reference", 20);
  const cancellationReason = field(form, "cancellationReason", 500);

  if (!isUuid(orderSessionId)) return { error: "That session no longer exists." };
  if (!cancellationReason) {
    return { fieldErrors: { cancellationReason: "Please give a reason for cancelling." } };
  }

  /* `orderId` on an `order_sessions` row never changes once written, so
     reading it unlocked before taking the lock carries no race - the lock
     key itself cannot go stale between this read and acquiring it. */
  const [existing] = await db
    .select({ orderId: orderSessions.orderId })
    .from(orderSessions)
    .where(eq(orderSessions.id, orderSessionId))
    .limit(1);
  if (!existing) return { error: "That session no longer exists." };

  let decided = true;

  await db.transaction(async (tx) => {
    await lockOrderForScheduling(tx, existing.orderId);

    const [updated] = await tx
      .update(orderSessions)
      .set({
        status: "cancelled",
        cancelledAt: new Date(),
        cancelledBy: admin.id,
        cancellationReason,
      })
      .where(
        and(eq(orderSessions.id, orderSessionId), sql`${orderSessions.status} in ('held', 'booked')`),
      )
      .returning({ id: orderSessions.id });

    if (!updated) {
      decided = false;
      return;
    }

    await compensateCancelledOrderSession(tx, orderSessionId);

    await audit({
      actor: { kind: "admin", id: admin.id },
      action: "order_session.cancelled",
      entityType: "order_session",
      entityId: orderSessionId,
      detail: { reason: cancellationReason },
      db: tx,
    });
  });

  if (!decided) {
    return { error: "That session has already changed - reload and try again." };
  }

  /* Same post-commit rule as scheduling: a Calendar failure must not undo a
     cancellation that is already correctly recorded and ledgered. Google
     emails both attendees its own cancellation notice for this leg; no
     separate platform email is sent for it. */
  const cancelledEvent = await cancelOrderSessionEvent(orderSessionId);
  if (!cancelledEvent.ok) {
    console.error(`[admin-scheduling] failed to cancel the calendar event for ${orderSessionId}:`, cancelledEvent.error);
  }

  revalidatePath(`/admin/orders/${reference}`);
  revalidatePath("/admin/orders");
  return { ok: "Session cancelled." };
}
