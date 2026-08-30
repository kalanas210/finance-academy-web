import "server-only";

import { and, asc, eq, gt, gte, inArray, lt, ne, sql, type SQL } from "drizzle-orm";

import { busyIntervals } from "@/lib/booking/holds";
import { getDb } from "@/lib/db";
import { bookingHolds, bookings, gigs, lessonSessions } from "@/lib/db/schema";
import { isUuid } from "@/lib/teacher-queries";

/**
 * Group occurrences: the thing a teacher schedules once and many students
 * book a seat of.
 *
 * The load-bearing idea, already anticipated by S1's schema (see
 * `lessonSessions`'s own comment), is that a group occurrence's
 * `lesson_sessions` row exists BEFORE any seat is sold. That is what lets
 * `fulfilPayment`'s concurrency guard be a plain `SELECT ... FOR UPDATE` on a
 * row that is already there rather than an advisory lock keyed on a value
 * that might not correspond to anything yet, and it is what lets a
 * scheduled-but-unsold occurrence show up everywhere a lesson session shows
 * up: the teacher's schedule, the admin sessions list, `ensureLessonRoom`.
 *
 * Nothing here writes a `booking_holds` row. That happens in
 * `src/lib/booking/group-checkout.ts`, once a student picks a seat, via
 * `takeHold`'s `exclusive: false` branch.
 */

type Db = NonNullable<ReturnType<typeof getDb>>;

/* ────────────────────────────────────────────────────────────────────────────
   Scheduling an occurrence
   ──────────────────────────────────────────────────────────────────────────── */

export type ScheduleOccurrenceInput = {
  gigId: string;
  /** The caller must already have verified this teacher owns the gig. */
  teacherProfileId: string;
  startsAt: Date;
};

export type ScheduleOccurrenceResult =
  | { ok: true; lessonSessionId: string }
  | { ok: false; reason: "not_group_gig" | "conflict" | "invalid_time" };

/**
 * Schedule one occurrence of a group gig.
 *
 * `endsAt` is always derived from the gig's own `durationMinutes` and never
 * accepted from the caller, matching every other place in this codebase that
 * derives money and time from a database row rather than trusting a value
 * that travelled through a form. Two conflict checks run, both required: a
 * one-to-one booking or in-flight checkout occupies the teacher's calendar the
 * same way it always has (`busyIntervals`, reading `booking_holds`), and
 * another already-scheduled group occurrence occupies it too, even though it
 * has no `booking_holds` row of its own until its first seat sells
 * (`teacherHasGroupOccurrenceConflict`, reading `lesson_sessions` directly).
 */
export async function scheduleGroupOccurrence(
  input: ScheduleOccurrenceInput,
): Promise<ScheduleOccurrenceResult> {
  const db = getDb();
  if (!db || !isUuid(input.gigId) || !isUuid(input.teacherProfileId)) {
    return { ok: false, reason: "not_group_gig" };
  }

  const [gigRow] = await db.select().from(gigs).where(eq(gigs.id, input.gigId)).limit(1);

  if (
    !gigRow ||
    gigRow.type !== "group" ||
    gigRow.teacherProfileId !== input.teacherProfileId ||
    !gigRow.seatCapacity ||
    gigRow.seatCapacity < 1
  ) {
    return { ok: false, reason: "not_group_gig" };
  }

  const startsAt = input.startsAt;
  if (Number.isNaN(startsAt.getTime()) || startsAt.getTime() <= Date.now()) {
    return { ok: false, reason: "invalid_time" };
  }

  const endsAt = new Date(startsAt.getTime() + gigRow.durationMinutes * 60_000);

  const [busy, conflict] = await Promise.all([
    busyIntervals(input.teacherProfileId, startsAt, endsAt),
    teacherHasGroupOccurrenceConflict(input.teacherProfileId, startsAt, endsAt),
  ]);

  if (busy.length > 0 || conflict) {
    return { ok: false, reason: "conflict" };
  }

  const [row] = await db
    .insert(lessonSessions)
    .values({
      teacherProfileId: input.teacherProfileId,
      gigId: input.gigId,
      status: "scheduled",
      startsAt,
      endsAt,
    })
    .returning({ id: lessonSessions.id });

  return { ok: true, lessonSessionId: row.id };
}

/**
 * Is this teacher already teaching a group class over this window?
 *
 * Scoped to group gigs only, on purpose: a one-to-one conflict is already
 * caught by `busyIntervals` via `booking_holds`, and re-checking it here would
 * be a second, redundant definition of the same fact. Overlap rather than
 * containment, matching `busyIntervals`'s own convention, so an occurrence
 * that begins before the window and runs into it still counts.
 */
export async function teacherHasGroupOccurrenceConflict(
  teacherProfileId: string,
  startsAt: Date,
  endsAt: Date,
  excludeLessonSessionId?: string,
): Promise<boolean> {
  const db = getDb();
  if (!db || !isUuid(teacherProfileId)) return false;

  const conditions = [
    eq(lessonSessions.teacherProfileId, teacherProfileId),
    eq(gigs.type, "group"),
    ne(lessonSessions.status, "cancelled"),
    lt(lessonSessions.startsAt, endsAt),
    gt(lessonSessions.endsAt, startsAt),
  ];
  if (excludeLessonSessionId && isUuid(excludeLessonSessionId)) {
    conditions.push(ne(lessonSessions.id, excludeLessonSessionId));
  }

  const rows = await db
    .select({ id: lessonSessions.id })
    .from(lessonSessions)
    .innerJoin(gigs, eq(gigs.id, lessonSessions.gigId))
    .where(and(...conditions))
    .limit(1);

  return rows.length > 0;
}

/* ────────────────────────────────────────────────────────────────────────────
   Reading occurrences, with seat counts
   ──────────────────────────────────────────────────────────────────────────── */

export type GroupOccurrence = {
  lessonSessionId: string;
  gigId: string;
  teacherProfileId: string;
  startsAt: Date;
  endsAt: Date;
  status: "scheduled" | "live" | "completed" | "cancelled";
  seatCapacity: number;
  seatsTaken: number;
  seatsHeld: number;
  seatsRemaining: number;
};

/**
 * The seat count this reader shows is a courtesy, not the authoritative
 * guard.
 *
 * It is what lets the booking UI disable a full occurrence before a student
 * even starts checkout, and what lets the teacher's own scheduler show how
 * full a class is. The number that actually decides whether a payment creates
 * a booking is a `COUNT` under `SELECT ... FOR UPDATE` inside
 * `fulfilPayment`, and the two can legitimately disagree for a few seconds
 * under load: this one reads confirmed bookings plus live, unexpired seat
 * holds, both of which can change the instant after this query runs.
 */
async function loadOccurrences(db: Db, where: SQL | undefined): Promise<GroupOccurrence[]> {
  const rows = await db
    .select({
      lessonSessionId: lessonSessions.id,
      gigId: gigs.id,
      teacherProfileId: gigs.teacherProfileId,
      startsAt: lessonSessions.startsAt,
      endsAt: lessonSessions.endsAt,
      status: lessonSessions.status,
      seatCapacity: gigs.seatCapacity,
    })
    .from(lessonSessions)
    .innerJoin(gigs, eq(gigs.id, lessonSessions.gigId))
    .where(where)
    .orderBy(asc(lessonSessions.startsAt));

  if (rows.length === 0) return [];

  const ids = rows.map((row) => row.lessonSessionId);

  /* Two independent aggregates, one per table, merged in JS rather than
     joined in SQL: a booking and a booking hold are unrelated row shapes, and
     joining them would multiply one against the other instead of adding them. */
  const [takenRows, heldRows] = await Promise.all([
    db
      .select({ lessonSessionId: bookings.lessonSessionId, n: sql<number>`count(*)::int` })
      .from(bookings)
      .where(and(inArray(bookings.lessonSessionId, ids), ne(bookings.status, "cancelled")))
      .groupBy(bookings.lessonSessionId),
    db
      .select({ lessonSessionId: bookingHolds.lessonSessionId, n: sql<number>`count(*)::int` })
      .from(bookingHolds)
      .where(
        and(
          inArray(bookingHolds.lessonSessionId, ids),
          eq(bookingHolds.exclusive, false),
          eq(bookingHolds.status, "pending"),
          gt(bookingHolds.expiresAt, sql`now()`),
        ),
      )
      .groupBy(bookingHolds.lessonSessionId),
  ]);

  const taken = new Map(takenRows.map((row) => [row.lessonSessionId, row.n]));
  const held = new Map(heldRows.map((row) => [row.lessonSessionId, row.n]));

  return rows.map((row) => {
    const seatCapacity = row.seatCapacity ?? 0;
    const seatsTaken = taken.get(row.lessonSessionId) ?? 0;
    const seatsHeld = held.get(row.lessonSessionId) ?? 0;

    return {
      lessonSessionId: row.lessonSessionId,
      gigId: row.gigId,
      teacherProfileId: row.teacherProfileId,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      status: row.status,
      seatCapacity,
      seatsTaken,
      seatsHeld,
      seatsRemaining: Math.max(0, seatCapacity - seatsTaken - seatsHeld),
    };
  });
}

/**
 * Every occurrence of one gig, soonest first.
 *
 * `includePast` is for the teacher's own management screen, which wants the
 * full history including cancelled occurrences. The default (used by the
 * public "pick a seat" endpoint) excludes both the past and anything
 * cancelled, since neither can be booked.
 */
export async function occurrencesForGig(
  gigId: string,
  opts?: { includePast?: boolean },
): Promise<GroupOccurrence[]> {
  const db = getDb();
  if (!db || !isUuid(gigId)) return [];

  const conditions = [eq(lessonSessions.gigId, gigId), eq(gigs.type, "group")];
  if (!opts?.includePast) {
    conditions.push(gte(lessonSessions.startsAt, sql`now()`));
    conditions.push(ne(lessonSessions.status, "cancelled"));
  }

  return loadOccurrences(db, and(...conditions));
}

/**
 * One occurrence, or null.
 *
 * Scoped to `gigs.type = 'group'` as well as the id, same as
 * `occurrencesForGig`: a `lesson_sessions` row created by an ordinary
 * one-to-one booking must never be readable as a "group occurrence" through
 * this function, however it got a caller's id. Not merely tidy: it is what
 * keeps `startGroupCheckout` from ever being handed something that is not
 * really a group occurrence to sell a seat of.
 */
export async function occurrenceById(lessonSessionId: string): Promise<GroupOccurrence | null> {
  const db = getDb();
  if (!db || !isUuid(lessonSessionId)) return null;

  const rows = await loadOccurrences(
    db,
    and(eq(lessonSessions.id, lessonSessionId), eq(gigs.type, "group")),
  );
  return rows[0] ?? null;
}
