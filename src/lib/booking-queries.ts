import "server-only";
import { and, asc, desc, eq, gte, inArray, lt, notInArray, or, sql, type SQL } from "drizzle-orm";

import { holdByReference } from "@/lib/booking/holds";
import type { BookingStatusValue } from "@/lib/booking/policy";
import { isBookingReference } from "@/lib/booking/reference";
import { getDb } from "@/lib/db";
import {
  bookings,
  gigs,
  lessonSessions,
  payments,
  teacherProfiles,
  user,
  type Booking,
  type BookingHold,
  type Gig,
  type LessonSession,
  type Payment,
} from "@/lib/db/schema";
import type { Currency, RegionId } from "@/lib/regions";

/**
 * Reads for the bookings surfaces: the student's list and detail pages, the
 * teacher's schedule, and the actions that change a booking.
 *
 * Every read here is scoped by who is asking. `bookingByReference` returns null
 * rather than throwing or answering 403 when the viewer has no claim on the
 * row, so a reference that belongs to somebody else is indistinguishable from
 * one that was never minted. References are short and quotable by design, which
 * is exactly what makes an endpoint that confirms their existence worth
 * avoiding: it would turn a support-friendly code into an enumerable one.
 *
 * Nothing here writes. The cancel, reschedule and waive actions live in
 * `src/lib/booking-actions.ts` and re-check ownership themselves rather than
 * trusting the page that offered the button, because a Server Action is
 * reachable without that page ever having rendered.
 */

/** The two statuses that mean a lesson is still expected to happen. */
const LIVE_STATUSES: BookingStatusValue[] = ["pending", "confirmed"];

export type BookingListItem = {
  reference: string;
  status: BookingStatusValue;
  startsAt: Date;
  endsAt: Date;
  /** The student's zone, from bookings.timezone. */
  timezone: string;
  durationMinutes: number;
  gigTitle: string;
  subject: string;
  teacherSlug: string | null;
  teacherName: string;
  studentName: string;
  region: RegionId | null;
  currency: Currency | null;
  amountMinor: number | null;
  feeWaived: boolean;
  cancelledAt: Date | null;
};

export type BookingScope = "upcoming" | "past" | "all";

/**
 * What each scope means, in one place.
 *
 * "Upcoming" is deliberately not simply "in the future": a lesson cancelled for
 * next Tuesday is not something a student is waiting for, and leaving it in the
 * upcoming list would have them turn up to it. Everything that is not upcoming
 * is past, cancellations included, so the two lists together always account for
 * every row and nothing can fall between them.
 */
function scopeWhere(scope: BookingScope, now: Date): SQL | undefined {
  if (scope === "upcoming") {
    return and(gte(bookings.startsAt, now), inArray(bookings.status, LIVE_STATUSES));
  }
  if (scope === "past") {
    return or(lt(bookings.startsAt, now), notInArray(bookings.status, LIVE_STATUSES));
  }
  return undefined;
}

/**
 * Every column the two list queries share.
 *
 * A gig or a teacher profile can be deleted out from under a booking, since
 * both foreign keys are `on delete set null`, so the joins are left joins and
 * the fallbacks in `listBookings` are real cases rather than defensive noise: a
 * student must still be able to see the lesson they paid for after a teacher
 * has left the site.
 */
const LIST_COLUMNS = {
  reference: bookings.reference,
  status: bookings.status,
  startsAt: bookings.startsAt,
  endsAt: bookings.endsAt,
  timezone: bookings.timezone,
  gigTitle: gigs.title,
  gigSubject: gigs.subject,
  packageLabel: bookings.packageLabel,
  guestSubject: bookings.guestSubject,
  guestName: bookings.guestName,
  teacherSlug: teacherProfiles.slug,
  teacherName: teacherProfiles.displayName,
  studentName: user.name,
  region: bookings.region,
  currency: bookings.currency,
  amountMinor: bookings.amountMinor,
  feeWaived: bookings.feeWaived,
  cancelledAt: bookings.cancelledAt,
};

const MS_PER_MINUTE = 60_000;

async function listBookings(
  ownership: SQL,
  opts: { scope?: BookingScope; limit?: number } | undefined,
): Promise<BookingListItem[]> {
  const db = getDb();
  if (!db) return [];

  const scope = opts?.scope ?? "upcoming";
  const limit = Math.min(Math.max(1, opts?.limit ?? 50), 200);
  const now = new Date();

  const rows = await db
    .select(LIST_COLUMNS)
    .from(bookings)
    .leftJoin(gigs, eq(gigs.id, bookings.gigId))
    .leftJoin(teacherProfiles, eq(teacherProfiles.id, bookings.teacherProfileId))
    .leftJoin(user, eq(user.id, bookings.studentId))
    .where(and(ownership, scopeWhere(scope, now)))
    /* Soonest first while a lesson is still ahead, most recent first once it is
       behind. Both orders put the row the reader came for at the top. */
    .orderBy(scope === "upcoming" ? asc(bookings.startsAt) : desc(bookings.startsAt))
    .limit(limit);

  return rows.map((row) => ({
    reference: row.reference,
    status: row.status,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    timezone: row.timezone,
    /* Derived from the booked instants rather than read off the gig. The gig's
       duration is whatever the teacher last saved, which is not necessarily
       what this student bought. */
    durationMinutes: Math.max(
      0,
      Math.round((row.endsAt.getTime() - row.startsAt.getTime()) / MS_PER_MINUTE),
    ),
    gigTitle: row.gigTitle ?? row.packageLabel ?? "Lesson",
    subject: row.gigSubject ?? row.guestSubject ?? "",
    teacherSlug: row.teacherSlug,
    teacherName: row.teacherName ?? "Your teacher",
    studentName: row.studentName ?? row.guestName ?? "Student",
    region: row.region,
    currency: row.currency,
    amountMinor: row.amountMinor,
    feeWaived: row.feeWaived,
    cancelledAt: row.cancelledAt,
  }));
}

export async function bookingsForStudent(
  userId: string,
  opts?: { scope?: BookingScope; limit?: number },
): Promise<BookingListItem[]> {
  return listBookings(eq(bookings.studentId, userId), opts);
}

export async function bookingsForTeacher(
  teacherProfileId: string,
  opts?: { scope?: BookingScope; limit?: number },
): Promise<BookingListItem[]> {
  return listBookings(eq(bookings.teacherProfileId, teacherProfileId), opts);
}

export type BookingDetail = {
  booking: Booking;
  session: LessonSession | null;
  gig: Gig | null;
  hold: BookingHold | null;
  payment: Payment | null;
  teacher: { profileId: string; slug: string; displayName: string; timezone: string } | null;
  student: { id: string; name: string; email: string } | null;
  /** How the viewer is related to this row. Drives which controls render. */
  viewerRole: "student" | "teacher" | "admin";
};

/**
 * One booking, with everything a page or an action needs in order to decide
 * about it.
 *
 * Returns null when the reference does not exist OR the viewer is not its
 * student, its teacher, or an admin. Deliberately not a 403: a surface that
 * answered "forbidden" for a real reference and "not found" for an invented one
 * would confirm which references exist.
 *
 * The roles are tested in order of closeness to the row, so somebody who is
 * both an admin and the student reads as the student. What they get is their
 * own booking with their own controls, rather than a moderation view of it.
 */
export async function bookingByReference(
  reference: string,
  viewer: { userId: string; isAdmin: boolean; teacherProfileId: string | null },
): Promise<BookingDetail | null> {
  const db = getDb();
  if (!db) return null;

  /* Shape-checked before it reaches Postgres. The column is plain text, so a
     malformed value would not error: it would quietly scan for something that
     cannot exist. */
  if (!isBookingReference(reference)) return null;

  const [booking] = await db
    .select()
    .from(bookings)
    .where(eq(bookings.reference, reference))
    .limit(1);

  if (!booking) return null;

  const viewerRole: BookingDetail["viewerRole"] | null =
    booking.studentId && booking.studentId === viewer.userId
      ? "student"
      : viewer.teacherProfileId && booking.teacherProfileId === viewer.teacherProfileId
        ? "teacher"
        : viewer.isAdmin
          ? "admin"
          : null;

  if (!viewerRole) return null;

  /* Six independent lookups, so they go together rather than one after the
     other: on a VPS with the database on another host, running them in series
     would cost six round trips to render one page. */
  const [sessionRows, gigRows, teacherRows, studentRows, paymentRows, hold] = await Promise.all([
    booking.lessonSessionId
      ? db
          .select()
          .from(lessonSessions)
          .where(eq(lessonSessions.id, booking.lessonSessionId))
          .limit(1)
      : Promise.resolve([]),

    booking.gigId
      ? db.select().from(gigs).where(eq(gigs.id, booking.gigId)).limit(1)
      : Promise.resolve([]),

    booking.teacherProfileId
      ? db
          .select({
            profileId: teacherProfiles.id,
            slug: teacherProfiles.slug,
            displayName: teacherProfiles.displayName,
            timezone: teacherProfiles.timezone,
          })
          .from(teacherProfiles)
          .where(eq(teacherProfiles.id, booking.teacherProfileId))
          .limit(1)
      : Promise.resolve([]),

    booking.studentId
      ? db
          .select({ id: user.id, name: user.name, email: user.email })
          .from(user)
          .where(eq(user.id, booking.studentId))
          .limit(1)
      : Promise.resolve([]),

    /*
     * The payment that actually settled, ahead of any earlier attempt on the
     * same order. A declined first try and a successful second one both carry
     * this order id, and every question a reader has about money is about the
     * one that took it.
     */
    db
      .select()
      .from(payments)
      .where(or(eq(payments.bookingId, booking.id), eq(payments.orderId, booking.reference)))
      .orderBy(sql`(${payments.status} = 'paid') desc`, desc(payments.createdAt))
      .limit(1),

    holdByReference(booking.reference),
  ]);

  return {
    booking,
    session: sessionRows[0] ?? null,
    gig: gigRows[0] ?? null,
    hold,
    payment: paymentRows[0] ?? null,
    teacher: teacherRows[0] ?? null,
    student: studentRows[0] ?? null,
    viewerRole,
  };
}

/*
 * The counts behind the two entry points: the card in the account aside and the
 * teacher's schedule header. One round trip each, using Postgres FILTER rather
 * than three separate queries, because both are rendered beside something that
 * already costs a query of its own.
 */

export async function bookingCountsForTeacher(
  teacherProfileId: string,
): Promise<{ upcoming: number; past: number; cancelled: number }> {
  const db = getDb();
  if (!db) return { upcoming: 0, past: 0, cancelled: 0 };

  const [row] = await db
    .select({
      upcoming: sql<number>`count(*) filter (where ${bookings.startsAt} >= now() and ${bookings.status} in ('pending', 'confirmed'))::int`,
      /* Past excludes cancellations, so the three numbers add up to the total
         instead of counting a cancelled lesson twice. */
      past: sql<number>`count(*) filter (where (${bookings.startsAt} < now() or ${bookings.status} not in ('pending', 'confirmed')) and ${bookings.status} not in ('cancelled', 'refunded'))::int`,
      cancelled: sql<number>`count(*) filter (where ${bookings.status} in ('cancelled', 'refunded'))::int`,
    })
    .from(bookings)
    .where(eq(bookings.teacherProfileId, teacherProfileId));

  return {
    upcoming: row?.upcoming ?? 0,
    past: row?.past ?? 0,
    cancelled: row?.cancelled ?? 0,
  };
}

export async function bookingCountsForStudent(
  userId: string,
): Promise<{ upcoming: number; past: number }> {
  const db = getDb();
  if (!db) return { upcoming: 0, past: 0 };

  const [row] = await db
    .select({
      upcoming: sql<number>`count(*) filter (where ${bookings.startsAt} >= now() and ${bookings.status} in ('pending', 'confirmed'))::int`,
      /* Everything that is not upcoming, matching the "past" list exactly, so
         the number on the account card and the length of that list agree. */
      past: sql<number>`count(*) filter (where ${bookings.startsAt} < now() or ${bookings.status} not in ('pending', 'confirmed'))::int`,
    })
    .from(bookings)
    .where(eq(bookings.studentId, userId));

  return { upcoming: row?.upcoming ?? 0, past: row?.past ?? 0 };
}
