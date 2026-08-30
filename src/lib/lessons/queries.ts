import "server-only";
import { and, asc, desc, eq, sql } from "drizzle-orm";

import { isValidTimezone } from "@/lib/booking/timezones";
import { getDb } from "@/lib/db";
import {
  bookings,
  gigs,
  lessonSessionParticipants,
  lessonSessions,
  teacherProfiles,
  user as userTable,
  type Booking,
  type LessonSession,
} from "@/lib/db/schema";
import { isUuid } from "@/lib/teacher-queries";

/**
 * Reads for the lesson room, scoped by who is asking.
 *
 * `lessonForViewer` is the whole authorisation story for `/lessons/[id]`. It
 * answers null unless the reader is this lesson's student, its teacher, or an
 * admin, and the page turns every null into a 404. Deliberately not a 403,
 * matching `bookingByReference`: a surface that said "forbidden" for a real id
 * and "not found" for an invented one would confirm which lessons exist, and
 * these ids travel in emails and calendar files, further than anyone intends.
 *
 * Nothing here writes, and nothing here decides about consent. The consent gate
 * is `canBook()` on the page itself: it depends on the signed-in account rather
 * than on the row, and S1 put that rule in exactly one function.
 *
 * Operators come straight from drizzle-orm, as they do in the sibling module
 * `src/lib/booking-queries.ts`. The re-export on `teacher-queries` exists so
 * that PAGES never reach for drizzle; a query module is where the query lives.
 */

/** `lesson_sessions.status`, spelled out so a client component can hold one. */
export type LessonSessionStatusValue = "scheduled" | "live" | "completed" | "cancelled";

/** How a reader is related to a lesson. Not a database value. */
export type LessonViewerRole = "student" | "teacher" | "admin";

/** One join interval from `lesson_session_participants`. */
export type LessonParticipantRow = {
  id: string;
  userId: string | null;
  role: "student" | "teacher" | "admin";
  displayName: string | null;
  joinedAt: Date | null;
  leftAt: Date | null;
};

export type LessonView = {
  session: LessonSession;
  gig: { id: string; title: string; subject: string; durationMinutes: number } | null;
  teacher: { profileId: string; slug: string; displayName: string; timezone: string } | null;
  /** The viewer's own booking. Null when the viewer is the teacher or an admin. */
  booking: Booking | null;
  /** Confirmed bookings on this session. 1 today, many once S7 lands group seats. */
  bookingCount: number;
  viewerRole: LessonViewerRole;
  /**
   * The zone every time on the page is rendered in: the viewer's own booking
   * zone, else the teacher's, else UTC. Never the server clock and never the
   * browser's, so a lesson reads at the same o'clock here as it does on the
   * receipt and in the calendar invitation the student already holds.
   */
  timezone: string;
};

/**
 * One lesson, for one reader, or null.
 *
 * Roles are tested in order of closeness to the row, exactly as
 * `bookingByReference` does, so somebody who is both an admin and the student
 * reads as the student: they get their own lesson with their own join door,
 * rather than a moderation view of it.
 */
export async function lessonForViewer(
  lessonSessionId: string,
  viewer: { userId: string; isAdmin: boolean; teacherProfileId: string | null },
): Promise<LessonView | null> {
  const db = getDb();
  if (!db) return null;

  /* Shape-checked before it reaches Postgres. The column is a uuid, so a
     hand-typed id raises a driver error rather than simply matching nothing,
     and an error page is a worse answer to a bad url than a plain 404. */
  if (!isUuid(lessonSessionId)) return null;

  const [session] = await db
    .select()
    .from(lessonSessions)
    .where(eq(lessonSessions.id, lessonSessionId))
    .limit(1);

  if (!session) return null;

  /* Any status, on purpose. A student whose lesson was cancelled or refunded is
     still that lesson's student and is owed the page that says so, rather than
     a 404 reading as though the lesson had never existed. Confirmed rows sort
     first, so a group seat that was rebooked cannot hand back the dead one. */
  const [booking] = await db
    .select()
    .from(bookings)
    .where(
      and(eq(bookings.lessonSessionId, lessonSessionId), eq(bookings.studentId, viewer.userId)),
    )
    .orderBy(sql`(${bookings.status} = 'confirmed') desc`, desc(bookings.createdAt))
    .limit(1);

  const viewerRole: LessonViewerRole | null = booking
    ? "student"
    : viewer.teacherProfileId && session.teacherProfileId === viewer.teacherProfileId
      ? "teacher"
      : viewer.isAdmin
        ? "admin"
        : null;

  if (!viewerRole) return null;

  /* Three independent lookups, so they cost one round trip rather than three.
     A gig and a teacher profile can both be deleted out from under a lesson
     (`on delete set null` on either key), which is why each one is optional
     here: a student must still be able to open a lesson they have paid for
     after the teacher has left the site. */
  const [gigRows, teacherRows, countRows] = await Promise.all([
    session.gigId
      ? db
          .select({
            id: gigs.id,
            title: gigs.title,
            subject: gigs.subject,
            durationMinutes: gigs.durationMinutes,
          })
          .from(gigs)
          .where(eq(gigs.id, session.gigId))
          .limit(1)
      : Promise.resolve([]),

    session.teacherProfileId
      ? db
          .select({
            profileId: teacherProfiles.id,
            slug: teacherProfiles.slug,
            displayName: teacherProfiles.displayName,
            timezone: teacherProfiles.timezone,
          })
          .from(teacherProfiles)
          .where(eq(teacherProfiles.id, session.teacherProfileId))
          .limit(1)
      : Promise.resolve([]),

    db
      .select({ n: sql<number>`count(*)::int` })
      .from(bookings)
      .where(and(eq(bookings.lessonSessionId, lessonSessionId), eq(bookings.status, "confirmed"))),
  ]);

  const teacher = teacherRows[0] ?? null;

  /* A stored zone is trusted only while it is still a zone this runtime knows.
     The IANA database renames and retires entries, and an unknown identifier
     makes every Intl call on the page throw rather than render a lesson time. */
  const candidate = booking?.timezone ?? teacher?.timezone ?? "UTC";

  return {
    session,
    gig: gigRows[0] ?? null,
    teacher,
    booking: booking ?? null,
    bookingCount: countRows[0]?.n ?? 0,
    viewerRole,
    timezone: isValidTimezone(candidate) ? candidate : "UTC",
  };
}

/**
 * Every join and leave interval on one lesson, oldest first.
 *
 * Written by the Whereby webhook, so an install with no webhook secret has none
 * of these at all. Every caller has to read an empty list as "we do not know",
 * never as "nobody turned up".
 */
export async function participantsForSession(
  lessonSessionId: string,
): Promise<LessonParticipantRow[]> {
  const db = getDb();
  if (!db) return [];
  if (!isUuid(lessonSessionId)) return [];

  return db
    .select({
      id: lessonSessionParticipants.id,
      userId: lessonSessionParticipants.userId,
      role: lessonSessionParticipants.role,
      displayName: lessonSessionParticipants.displayName,
      joinedAt: lessonSessionParticipants.joinedAt,
      leftAt: lessonSessionParticipants.leftAt,
    })
    .from(lessonSessionParticipants)
    .where(eq(lessonSessionParticipants.lessonSessionId, lessonSessionId))
    /* By creation, not by joinedAt: a leave that arrives before its own join
       leaves a row whose joinedAt is null, and ordering on a nullable column
       would push those to one end and break the reading order of the timeline. */
    .orderBy(asc(lessonSessionParticipants.createdAt));
}

/** One seat of a group occurrence, for the teacher's and admin's own eyes only. */
export type SeatRosterRow = {
  bookingId: string;
  studentName: string | null;
  status: Booking["status"];
};

/**
 * Every seat booked on one lesson session, S7 groups.
 *
 * A student sees only `bookingCount` (a number) on `/lessons/[id]`, matching
 * what the ground truth actually asked for: the roster with names is for the
 * teacher running the class and for admin oversight, never for another
 * student in the same class to read off classmates' names. `lessonForViewer`
 * is what decides who may see the page at all; this is an additional read for
 * the two roles allowed to see who else is coming.
 *
 * Whatever its status, on purpose, mirroring `adminLessonDetail`'s own
 * bookings query: a cancelled seat is part of the roster's story too, rather
 * than a name that silently disappears with no explanation of where it went.
 */
export async function seatRosterForSession(lessonSessionId: string): Promise<SeatRosterRow[]> {
  const db = getDb();
  if (!db || !isUuid(lessonSessionId)) return [];

  const rows = await db
    .select({
      bookingId: bookings.id,
      studentName: userTable.name,
      status: bookings.status,
    })
    .from(bookings)
    .leftJoin(userTable, eq(userTable.id, bookings.studentId))
    .where(eq(bookings.lessonSessionId, lessonSessionId))
    /* Confirmed seats first, then a cancelled one at the end, so a roster
       reads as "who is coming" with the exceptions trailing rather than
       interleaved by whenever each seat happened to be booked. */
    .orderBy(sql`(${bookings.status} = 'cancelled') asc`, asc(bookings.createdAt));

  return rows;
}
