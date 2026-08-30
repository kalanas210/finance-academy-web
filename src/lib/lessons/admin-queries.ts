import "server-only";
import { and, asc, desc, eq, gte, isNull, isNotNull, lt, ne, sql } from "drizzle-orm";

import type { BookingStatusValue } from "@/lib/booking/policy";
import { getDb } from "@/lib/db";
import {
  auditLog,
  bookings,
  gigs,
  lessonSessionParticipants,
  lessonSessions,
  teacherProfiles,
  user as userTable,
  type LessonSession,
} from "@/lib/db/schema";
import { participantsForSession } from "@/lib/lessons/queries";
import type { LessonParticipantRow, LessonSessionStatusValue } from "@/lib/lessons/queries";
import { isUuid } from "@/lib/teacher-queries";
import { isSimulatedRoom, SIMULATED_MEETING_PREFIX } from "@/lib/whereby";

/**
 * Every read the admin lessons area does.
 *
 * Kept apart from `src/lib/lessons/queries.ts` on purpose. That module answers
 * "may this person see this lesson, and which door do they go through": it is
 * the participant's view, and it hands out room urls. This one answers "what
 * has happened across every lesson on the platform", which is a different
 * question, for a different reader, over a deliberately different set of
 * columns.
 *
 * The list never selects `room_url` or `host_room_url`. An admin does not get a
 * door into a child's lesson; their access to what happened is the recording,
 * through the audited player. A url that is never read cannot be leaked into a
 * page payload by a later careless render.
 *
 * Every function opens with the `getDb()` guard and returns a benign default,
 * so /admin still renders with DATABASE_URL unset.
 */

/* ────────────────────────────────────────────────────────────────────────────
   The list
   ──────────────────────────────────────────────────────────────────────────── */

export type AdminLessonFilter = "upcoming" | "finished" | "recorded" | "missing" | "held" | null;

export type AdminLessonRow = {
  id: string;
  status: LessonSessionStatusValue;
  startsAt: Date;
  endsAt: Date;
  teacherProfileId: string | null;
  teacherName: string | null;
  gigTitle: string | null;
  /** Confirmed bookings on this session. More than one once S7 lands seats. */
  seatCount: number;
  hasRoom: boolean;
  simulatedRoom: boolean;
  recordingId: string | null;
  recordingStatus: string | null;
  recordingDeletedAt: Date | null;
  deleteAfter: Date | null;
  hold: boolean;
  /** Distinct people seen in lesson_session_participants. */
  participantCount: number;
};

/** Nothing on this screen has any business reading ten thousand rows. */
const MAX_ROWS = 200;

/**
 * Confirmed bookings on one session, as a correlated subquery.
 *
 * A join plus a GROUP BY would work too, but it would mean grouping by every
 * selected column of three tables, and one forgotten column there turns a row
 * per lesson into a row per booking with nothing visibly failing.
 */
const seatCountSql = sql<number>`(
  select count(*)::int from ${bookings}
   where ${bookings.lessonSessionId} = ${lessonSessions.id}
     and ${bookings.status} = 'confirmed'
)`;

/**
 * How many distinct people actually turned up.
 *
 * `coalesce(user_id, client_id)` rather than `user_id` alone: a client that
 * joined without our metadata still has a client id, and counting only the ones
 * we could identify would report a lesson somebody was demonstrably sitting in
 * as empty. That is exactly the case an admin opens this screen to find.
 */
const participantCountSql = sql<number>`(
  select count(distinct coalesce(${lessonSessionParticipants.userId}, ${lessonSessionParticipants.clientId}))::int
    from ${lessonSessionParticipants}
   where ${lessonSessionParticipants.lessonSessionId} = ${lessonSessions.id}
)`;

/**
 * A room counts as provisioned only when all three columns are there.
 *
 * A half written row, from a crash between the Whereby call and the update,
 * has to read as "no room" so the lesson page heals it, rather than as a room
 * whose url goes nowhere.
 */
const hasRoomSql = sql<boolean>`(
  ${lessonSessions.wherebyMeetingId} is not null
  and ${lessonSessions.roomUrl} is not null
  and ${lessonSessions.hostRoomUrl} is not null
)`;

/**
 * The `isSimulatedRoom` test, in SQL, so a predicate can use it.
 *
 * A keyless install stands in a placeholder room for every lesson and never
 * records anything, by design. Counting those as recordings that went missing
 * would put a permanent amber warning on the client's own machine and on every
 * fresh clone, which is the fastest way to teach an admin that the warning
 * means nothing.
 */
const notSimulatedSql = sql<boolean>`coalesce(${lessonSessions.wherebyMeetingId}, '') not like ${`${SIMULATED_MEETING_PREFIX}%`}`;

export async function adminLessons(
  filter: AdminLessonFilter,
  limit = 100,
): Promise<AdminLessonRow[]> {
  const db = getDb();
  if (!db) return [];

  /* One reading of "now" for the whole query, so the predicates below cannot
     disagree with each other by a few milliseconds. */
  const now = new Date();

  /*
   * These predicates are the contract between this module and the filter row on
   * the page, and the "missing" one is also the contract with the stat card and
   * the warning notice: all three read it, so they cannot disagree.
   *
   * It is deliberately a SUPERSET of what the nightly job emails about, and the
   * two are not meant to match. `alertMissingRecordings` additionally requires
   * the lesson to be marked `completed`, allows an hour's grace for Whereby to
   * finish uploading, looks back only seven days, and sends once per lesson.
   * This screen shows a gap the moment it exists and keeps showing it, because
   * the job's job is to interrupt somebody and this screen's job is to be
   * looked at. A number here with no email behind it is correct.
   *
   * The one condition they share on purpose is the simulated-room exclusion:
   * a stand-in room on a keyless install has nothing to record, so neither
   * surface may call it a missing recording.
   */
  const predicate =
    filter === "upcoming"
      ? and(ne(lessonSessions.status, "cancelled"), gte(lessonSessions.endsAt, now))
      : filter === "finished"
        ? lt(lessonSessions.endsAt, now)
        : filter === "recorded"
          ? and(isNotNull(lessonSessions.recordingId), isNull(lessonSessions.recordingDeletedAt))
          : filter === "missing"
            ? and(
                lt(lessonSessions.endsAt, now),
                ne(lessonSessions.status, "cancelled"),
                isNull(lessonSessions.recordingId),
                notSimulatedSql,
              )
            : filter === "held"
              ? eq(lessonSessions.hold, true)
              : undefined;

  /* Upcoming reads forwards, because the next lesson is the interesting one.
     Everything else reads backwards, because the most recent thing that
     happened is. */
  const order = filter === "upcoming" ? asc(lessonSessions.startsAt) : desc(lessonSessions.startsAt);

  const rows = await db
    .select({
      id: lessonSessions.id,
      status: lessonSessions.status,
      startsAt: lessonSessions.startsAt,
      endsAt: lessonSessions.endsAt,
      teacherProfileId: lessonSessions.teacherProfileId,
      teacherName: teacherProfiles.displayName,
      gigTitle: gigs.title,
      /* The meeting id, and never the urls. The id is all this screen needs:
         it is what says whether the room came from the keyless fallback. */
      wherebyMeetingId: lessonSessions.wherebyMeetingId,
      hasRoom: hasRoomSql,
      recordingId: lessonSessions.recordingId,
      recordingStatus: lessonSessions.recordingStatus,
      recordingDeletedAt: lessonSessions.recordingDeletedAt,
      deleteAfter: lessonSessions.deleteAfter,
      hold: lessonSessions.hold,
      seatCount: seatCountSql,
      participantCount: participantCountSql,
    })
    .from(lessonSessions)
    .leftJoin(teacherProfiles, eq(teacherProfiles.id, lessonSessions.teacherProfileId))
    .leftJoin(gigs, eq(gigs.id, lessonSessions.gigId))
    .where(predicate)
    .orderBy(order)
    .limit(Math.min(Math.max(Math.trunc(limit), 1), MAX_ROWS));

  return rows.map((row) => ({
    id: row.id,
    status: row.status,
    startsAt: row.startsAt,
    endsAt: row.endsAt,
    teacherProfileId: row.teacherProfileId,
    teacherName: row.teacherName,
    gigTitle: row.gigTitle,
    seatCount: row.seatCount ?? 0,
    hasRoom: Boolean(row.hasRoom),
    simulatedRoom: isSimulatedRoom(row.wherebyMeetingId),
    recordingId: row.recordingId,
    recordingStatus: row.recordingStatus,
    recordingDeletedAt: row.recordingDeletedAt,
    deleteAfter: row.deleteAfter,
    hold: row.hold,
    participantCount: row.participantCount ?? 0,
  }));
}

/* ────────────────────────────────────────────────────────────────────────────
   One lesson
   ──────────────────────────────────────────────────────────────────────────── */

export type AdminLessonBooking = {
  id: string;
  reference: string;
  status: BookingStatusValue;
  studentName: string | null;
  studentEmail: string | null;
  timezone: string;
};

export type AdminRecordingView = { at: Date; adminName: string | null };

export type AdminLessonDetail = {
  /**
   * The whole row, room urls included, because a detail screen legitimately
   * needs almost all of it. The page renders none of the four room columns:
   * see the note at the top of this module about who gets a door.
   */
  session: LessonSession;
  teacher: { profileId: string; slug: string; displayName: string; timezone: string } | null;
  gig: { id: string; title: string; subject: string } | null;
  bookings: AdminLessonBooking[];
  participants: LessonParticipantRow[];
  /** audit_log, action "lesson.recording_viewed", newest first, capped. */
  recordingViews: AdminRecordingView[];
};

/** A screen's worth. The audit table itself keeps every one of them. */
const RECORDING_VIEW_LIMIT = 20;

export async function adminLessonDetail(id: string): Promise<AdminLessonDetail | null> {
  const db = getDb();
  /* Shape-checked before it reaches Postgres. A uuid column raises a database
     error on a hand-typed id, and an error is not something the page can turn
     into an honest 404. */
  if (!db || !isUuid(id)) return null;

  const [session] = await db
    .select()
    .from(lessonSessions)
    .where(eq(lessonSessions.id, id))
    .limit(1);

  if (!session) return null;

  /* Five independent lookups, so they go together rather than one after the
     other: with the database on another host, serialising them would cost five
     round trips to render one screen. */
  const [teacherRows, gigRows, bookingRows, participants, viewRows] = await Promise.all([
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

    session.gigId
      ? db
          .select({ id: gigs.id, title: gigs.title, subject: gigs.subject })
          .from(gigs)
          .where(eq(gigs.id, session.gigId))
          .limit(1)
      : Promise.resolve([]),

    /* Every booking on the session, whatever its status. A cancelled seat is
       part of the story of what happened to this lesson, and hiding it would
       leave an admin wondering why a room nobody booked has a recording. */
    db
      .select({
        id: bookings.id,
        reference: bookings.reference,
        status: bookings.status,
        studentName: userTable.name,
        studentEmail: userTable.email,
        timezone: bookings.timezone,
      })
      .from(bookings)
      .leftJoin(userTable, eq(userTable.id, bookings.studentId))
      .where(eq(bookings.lessonSessionId, id))
      .orderBy(asc(bookings.createdAt)),

    /* The same reader the lesson page uses, rather than a second copy of the
       join/leave ordering that would eventually drift from it. */
    participantsForSession(id),

    db
      .select({ at: auditLog.createdAt, adminName: userTable.name })
      .from(auditLog)
      .leftJoin(userTable, eq(userTable.id, auditLog.actorId))
      .where(
        and(
          eq(auditLog.action, "lesson.recording_viewed"),
          eq(auditLog.entityType, "lesson_session"),
          eq(auditLog.entityId, id),
        ),
      )
      .orderBy(desc(auditLog.createdAt))
      .limit(RECORDING_VIEW_LIMIT),
  ]);

  return {
    session,
    teacher: teacherRows[0] ?? null,
    gig: gigRows[0] ?? null,
    bookings: bookingRows,
    participants,
    recordingViews: viewRows,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   The recording player's own lookup
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * The three facts the player route needs, and nothing else.
 *
 * A separate reader rather than `adminLessonDetail`, because that one fires
 * five extra queries the player has no use for, and because a route that only
 * needs a recording id should not be holding a whole lesson, its roster and its
 * students' email addresses in memory while it redirects.
 */
export async function recordingForPlayback(
  id: string,
): Promise<{ recordingId: string | null; recordingDeletedAt: Date | null } | null> {
  const db = getDb();
  if (!db || !isUuid(id)) return null;

  const [row] = await db
    .select({
      recordingId: lessonSessions.recordingId,
      recordingDeletedAt: lessonSessions.recordingDeletedAt,
    })
    .from(lessonSessions)
    .where(eq(lessonSessions.id, id))
    .limit(1);

  return row ?? null;
}

/* ────────────────────────────────────────────────────────────────────────────
   The counts above the list
   ──────────────────────────────────────────────────────────────────────────── */

export type AdminLessonCounts = {
  upcoming: number;
  finishedToday: number;
  missingRecording: number;
  held: number;
};

/**
 * "Finished today" is measured as the last 24 hours, not as a calendar day.
 *
 * A calendar day would have to be somebody's day, and this platform runs across
 * four regions at once: whichever zone the server happened to be set to would
 * quietly decide what today meant, and the number would roll over at midnight
 * in a country none of these lessons happened in. A rolling day is the same
 * length everywhere, and the card on the page says so in words.
 */
const RECENT_WINDOW_MS = 24 * 60 * 60 * 1000;

export async function adminLessonCounts(): Promise<AdminLessonCounts> {
  const db = getDb();
  if (!db) return { upcoming: 0, finishedToday: 0, missingRecording: 0, held: 0 };

  const now = new Date();
  const since = new Date(now.getTime() - RECENT_WINDOW_MS);

  const count = { n: sql<number>`count(*)::int` };

  const [upcoming, finished, missing, held] = await Promise.all([
    db
      .select(count)
      .from(lessonSessions)
      .where(and(ne(lessonSessions.status, "cancelled"), gte(lessonSessions.endsAt, now))),

    db
      .select(count)
      .from(lessonSessions)
      .where(and(lt(lessonSessions.endsAt, now), gte(lessonSessions.endsAt, since))),

    /* Deliberately the same four conditions as the "missing" filter, so the
       card, the warning notice and the filtered list describe one set of
       lessons and the number always matches what clicking it shows. The
       retention job's alert is a narrower set on purpose; the note on the
       filter predicate above says why. */
    db
      .select(count)
      .from(lessonSessions)
      .where(
        and(
          lt(lessonSessions.endsAt, now),
          ne(lessonSessions.status, "cancelled"),
          isNull(lessonSessions.recordingId),
          notSimulatedSql,
        ),
      ),

    db.select(count).from(lessonSessions).where(eq(lessonSessions.hold, true)),
  ]);

  return {
    upcoming: upcoming[0]?.n ?? 0,
    finishedToday: finished[0]?.n ?? 0,
    missingRecording: missing[0]?.n ?? 0,
    held: held[0]?.n ?? 0,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   One number for the admin dashboard
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Sessions still ahead of us, of any kind: one-to-one or a group occurrence,
 * sold out or not yet holding a single seat.
 *
 * Deliberately `starts_at >= now()` rather than `adminLessonCounts().upcoming`'s
 * `ends_at >= now()`: that count is right for the lessons LIST, where a session
 * mid-lesson still belongs on the "upcoming" filter view, but the dashboard
 * tile is answering a different question ("how much is still ahead of us"),
 * and a lesson already under way is not ahead of anything. Two readers, two
 * honest answers, rather than a second definition of "upcoming" masquerading
 * as the first one.
 */
export async function upcomingSessionsCount(): Promise<number> {
  const db = getDb();
  if (!db) return 0;

  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(lessonSessions)
    .where(and(gte(lessonSessions.startsAt, new Date()), ne(lessonSessions.status, "cancelled")));

  return row?.n ?? 0;
}
