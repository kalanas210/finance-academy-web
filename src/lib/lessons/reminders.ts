import "server-only";

import { and, eq, exists, gte, isNull, lte, ne, sql } from "drizzle-orm";

import { isValidTimezone, timezoneLabel } from "@/lib/booking/timezones";
import { getDb, type Db } from "@/lib/db";
import { bookings, gigs, lessonSessions, teacherProfiles, user } from "@/lib/db/schema";
import { sendNotificationEmail } from "@/lib/email";
import { lessonUrl } from "@/lib/lessons/room";
import { RECORDING_RETENTION_DAYS } from "@/lib/whereby";

/**
 * The 24 hour and 1 hour reminders, and the first code in the repo to read the
 * four reminder stamps.
 *
 * S1 put `reminder_24_sent_at`, `reminder_1_sent_at` and their two teacher-side
 * twins on the tables and S4 only ever cleared them, on reschedule. This is the
 * writer they were waiting for, and the stamps are doing two jobs: they are the
 * record of what went out, and they are the lock that stops it going out twice.
 *
 * Two schedulers can be running at once, which is the whole reason the claim
 * below is shaped the way it is. The in-process node-cron job runs on every
 * app process, and a VPS with more than one container is expected to turn that
 * off and drive `/api/cron/reminders` from a single system crontab instead.
 * Neither arrangement may send a student the same email twice.
 */

export type ReminderRunResult = {
  studentsNotified: number;
  teachersNotified: number;
  /** Rows that were due but had already been stamped by a concurrent run. */
  skipped: number;
  errors: number;
};

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;

/**
 * How late a reminder may be and still be worth sending.
 *
 * The job runs every five minutes, so a reminder is normally minutes old. This
 * bound exists for the run after an outage: without it, a scheduler that was
 * down all night would come up and tell a student their lesson is "tomorrow"
 * about ten minutes before it starts, because a lesson starting soon satisfies
 * "at most 24 hours away" perfectly well.
 *
 * The cost is that a reminder missed by more than half an hour is never sent at
 * all. That is the right way round: a silent gap is a smaller failure than a
 * confidently wrong email, and the other reminder in the pair usually still
 * lands. Widen it here if the client would rather have late reminders.
 */
const CATCH_UP_MINUTES = 30;

/**
 * Rows one run will claim, per window and per audience.
 *
 * Eight queries at this cap is the worst case, and the job repeats in five
 * minutes. An uncapped run after a long outage would try to send every overdue
 * reminder in one pass and hold the process while it did.
 */
const MAX_PER_RUN = 200;

type ReminderWindow = {
  /** Hours before the start that this reminder belongs to. */
  hours: number;
  /** How the email opens, for both audiences. */
  lede: (subject: string) => string;
  subjectStudent: string;
  subjectTeacher: string;
};

const WINDOWS: readonly ReminderWindow[] = [
  {
    hours: 24,
    lede: (when) => `It starts ${when}, which is about a day from now.`,
    subjectStudent: "Your lesson is tomorrow",
    subjectTeacher: "You are teaching tomorrow",
  },
  {
    hours: 1,
    lede: (when) => `It starts ${when}, which is about an hour from now.`,
    subjectStudent: "Your lesson starts in an hour",
    subjectTeacher: "Your lesson starts in an hour",
  },
];

/**
 * The five-minutely job. Never throws.
 *
 * Every stage is caught on its own and every send is caught on its own, because
 * one student with a bouncing address must not stop the other forty reminders
 * in the same run.
 */
export async function sendDueReminders(now: Date = new Date()): Promise<ReminderRunResult> {
  const result: ReminderRunResult = {
    studentsNotified: 0,
    teachersNotified: 0,
    skipped: 0,
    errors: 0,
  };

  const db = getDb();
  if (!db) return result;

  for (const reminder of WINDOWS) {
    const bounds = dueBounds(now, reminder.hours);

    try {
      await remindStudents(db, reminder, bounds, result);
    } catch (error) {
      result.errors += 1;
      console.error(`[reminders] the ${reminder.hours}h student sweep failed:`, error);
    }

    try {
      await remindTeachers(db, reminder, bounds, result);
    } catch (error) {
      result.errors += 1;
      console.error(`[reminders] the ${reminder.hours}h teacher sweep failed:`, error);
    }
  }

  return result;
}

/**
 * The instants a lesson may start at for this reminder to be due right now.
 *
 * `earliest` is the catch-up floor and `latest` is the moment the reminder
 * becomes due. Both are in the future, because `hours` is always larger than
 * the catch-up window, so a lesson that has already begun can never match.
 */
function dueBounds(now: Date, hours: number): { earliest: Date; latest: Date } {
  const latest = new Date(now.getTime() + hours * HOUR_MS);
  const earliest = new Date(latest.getTime() - CATCH_UP_MINUTES * MINUTE_MS);
  return { earliest, latest };
}

/* ────────────────────────────────────────────────────────────────────────────
   Students, one per booking
   ──────────────────────────────────────────────────────────────────────────── */

async function remindStudents(
  db: Db,
  reminder: ReminderWindow,
  bounds: { earliest: Date; latest: Date },
  result: ReminderRunResult,
): Promise<void> {
  const stampColumn = reminder.hours === 24 ? bookings.reminder24SentAt : bookings.reminder1SentAt;

  const rows = await db
    .select({
      bookingId: bookings.id,
      reference: bookings.reference,
      lessonSessionId: bookings.lessonSessionId,
      startsAt: bookings.startsAt,
      timezone: bookings.timezone,
      studentName: user.name,
      studentEmail: user.email,
      teacherName: teacherProfiles.displayName,
      gigTitle: gigs.title,
    })
    .from(bookings)
    /* An inner join to the session, so a legacy guest booking from the retired
       single-tutor wizard cannot be picked up: it has no lesson, therefore no
       room, therefore nothing this email could usefully link to. The same join
       is what lets a cancelled lesson be excluded even when the booking row has
       not caught up. */
    .innerJoin(lessonSessions, eq(bookings.lessonSessionId, lessonSessions.id))
    /* And an inner join to the account, because the reminder needs somewhere to
       go. Guest rows carry an email in their own column and no account at all. */
    .innerJoin(user, eq(bookings.studentId, user.id))
    .leftJoin(teacherProfiles, eq(bookings.teacherProfileId, teacherProfiles.id))
    .leftJoin(gigs, eq(bookings.gigId, gigs.id))
    .where(
      and(
        eq(bookings.status, "confirmed"),
        ne(lessonSessions.status, "cancelled"),
        isNull(stampColumn),
        gte(bookings.startsAt, bounds.earliest),
        lte(bookings.startsAt, bounds.latest),
      ),
    )
    .limit(MAX_PER_RUN);

  for (const row of rows) {
    if (!row.lessonSessionId) continue;

    /* Claim before sending. See `claim` below for why this order. */
    const claimed = await claim(
      db
        .update(bookings)
        .set(reminder.hours === 24 ? { reminder24SentAt: new Date() } : { reminder1SentAt: new Date() })
        .where(and(eq(bookings.id, row.bookingId), isNull(stampColumn)))
        .returning({ id: bookings.id }),
    );
    if (!claimed) {
      result.skipped += 1;
      continue;
    }

    const zone = safeZone(row.timezone);
    const href = lessonUrl(row.lessonSessionId);

    try {
      const outcome = await sendNotificationEmail({
        to: row.studentEmail,
        subject: reminder.subjectStudent,
        heading: reminder.subjectStudent,
        lines: [
          `Hello ${firstName(row.studentName)}.`,
          `This is a reminder about your ${lessonDescription(row.gigTitle)} with ${row.teacherName ?? "your teacher"}.`,
          reminder.lede(whenLabel(row.startsAt, zone)),
          `Times are shown in ${timezoneLabel(zone)}.`,
          "The lesson runs on this website, so there is nothing to install and no link to keep track of. Open the lesson page and the room appears there shortly before the start.",
          `This lesson is recorded automatically. The recording is kept for ${RECORDING_RETENTION_DAYS} days and then deleted, and only an admin can view it.`,
          `Your booking reference is ${row.reference}.`,
        ],
        ...(href ? { action: { href, label: "Open the lesson room" } } : {}),
      });

      if (!outcome.ok) {
        result.errors += 1;
        console.error(`[reminders] student reminder failed for booking ${row.reference}: ${outcome.error}`);
        continue;
      }

      result.studentsNotified += 1;
    } catch (error) {
      result.errors += 1;
      console.error(`[reminders] student reminder threw for booking ${row.reference}:`, error);
    }
  }
}

/* ────────────────────────────────────────────────────────────────────────────
   Teachers, one per lesson
   ──────────────────────────────────────────────────────────────────────────── */

async function remindTeachers(
  db: Db,
  reminder: ReminderWindow,
  bounds: { earliest: Date; latest: Date },
  result: ReminderRunResult,
): Promise<void> {
  const stampColumn =
    reminder.hours === 24 ? lessonSessions.teacherReminder24SentAt : lessonSessions.teacherReminder1SentAt;

  const rows = await db
    .select({
      sessionId: lessonSessions.id,
      startsAt: lessonSessions.startsAt,
      teacherName: teacherProfiles.displayName,
      teacherTimezone: teacherProfiles.timezone,
      teacherEmail: user.email,
      gigTitle: gigs.title,
    })
    .from(lessonSessions)
    .innerJoin(teacherProfiles, eq(lessonSessions.teacherProfileId, teacherProfiles.id))
    .innerJoin(user, eq(teacherProfiles.userId, user.id))
    .leftJoin(gigs, eq(lessonSessions.gigId, gigs.id))
    .where(
      and(
        ne(lessonSessions.status, "cancelled"),
        isNull(stampColumn),
        gte(lessonSessions.startsAt, bounds.earliest),
        lte(lessonSessions.startsAt, bounds.latest),
        /* Keyed on the session rather than the booking, so a group lesson with
           six students sends the teacher one email rather than six. The
           existence check is what stops a session whose only booking was
           cancelled from reminding a teacher about a lesson nobody is coming
           to. */
        exists(
          db
            .select({ one: sql`1` })
            .from(bookings)
            .where(
              and(
                eq(bookings.lessonSessionId, lessonSessions.id),
                eq(bookings.status, "confirmed"),
              ),
            ),
        ),
      ),
    )
    .limit(MAX_PER_RUN);

  for (const row of rows) {
    const claimed = await claim(
      db
        .update(lessonSessions)
        .set(
          reminder.hours === 24
            ? { teacherReminder24SentAt: new Date() }
            : { teacherReminder1SentAt: new Date() },
        )
        .where(and(eq(lessonSessions.id, row.sessionId), isNull(stampColumn)))
        .returning({ id: lessonSessions.id }),
    );
    if (!claimed) {
      result.skipped += 1;
      continue;
    }

    const zone = safeZone(row.teacherTimezone);
    const href = lessonUrl(row.sessionId);

    try {
      const outcome = await sendNotificationEmail({
        to: row.teacherEmail,
        subject: reminder.subjectTeacher,
        heading: reminder.subjectTeacher,
        lines: [
          `Hello ${firstName(row.teacherName)}.`,
          `This is a reminder about your ${lessonDescription(row.gigTitle)}.`,
          reminder.lede(whenLabel(row.startsAt, zone)),
          `Times are shown in ${timezoneLabel(zone)}.`,
          "Open the lesson page a few minutes early. You join through the same page your students do, and you get the host controls there.",
          `The lesson is recorded automatically. The recording is kept for ${RECORDING_RETENTION_DAYS} days and then deleted.`,
        ],
        ...(href ? { action: { href, label: "Open the lesson room" } } : {}),
      });

      if (!outcome.ok) {
        result.errors += 1;
        console.error(`[reminders] teacher reminder failed for session ${row.sessionId}: ${outcome.error}`);
        continue;
      }

      result.teachersNotified += 1;
    } catch (error) {
      result.errors += 1;
      console.error(`[reminders] teacher reminder threw for session ${row.sessionId}:`, error);
    }
  }
}

/* ── Small helpers, local to this module ─────────────────────────────────── */

/**
 * Runs a conditional stamp and reports whether this process won it.
 *
 * The stamp is the claim, and it is written before the email is sent rather
 * than after. Both orders can fail: stamping first loses a reminder if the
 * process dies between the two, stamping afterwards sends the same reminder
 * from every scheduler that was running. A student who does not get a reminder
 * is mildly let down; a student who gets three is being spammed by a system
 * their parent is meant to trust, so a lost reminder is the better failure.
 *
 * The `isNull` predicate is what makes it a claim rather than a write: two runs
 * racing produce one row back and one empty result.
 */
async function claim(statement: Promise<{ id: string }[]>): Promise<boolean> {
  const rows = await statement;
  return rows.length > 0;
}

/**
 * A recipient's own zone, or UTC.
 *
 * `bookings.timezone` was chosen by the student at checkout and the teacher's
 * comes from their profile, so both are already the right zone to read the
 * lesson in. The guard is for a row written before the zone list settled: an
 * unknown zone would make `Intl.DateTimeFormat` throw, and a reminder job is
 * not the place to discover that.
 */
function safeZone(value: string | null | undefined): string {
  return value && isValidTimezone(value) ? value : "UTC";
}

/**
 * A lesson instant in a named zone.
 *
 * `Intl.DateTimeFormat` with an explicit `timeZone`, never `toZonedTime`; the
 * reason is written out at src/lib/booking/timezones.ts:15-31 and it matters
 * most in code like this, which runs on a server whose own zone has nothing to
 * do with either person in the lesson.
 */
function whenLabel(instant: Date, zone: string): string {
  return new Intl.DateTimeFormat("en-NZ", {
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone,
  }).format(instant);
}

/** "Sarah Okafor" reads as "Sarah". An empty name reads as "there". */
function firstName(value: string | null | undefined): string {
  const first = value?.trim().split(/\s+/)[0];
  return first && first.length > 0 ? first : "there";
}

/**
 * "Algebra Foundations lesson", or just "lesson".
 *
 * The gig is joined in with a LEFT JOIN because `lesson_sessions.gig_id` is
 * nullable and set null on delete: a gig a teacher has since removed must not
 * cost a student their reminder.
 */
function lessonDescription(title: string | null | undefined): string {
  const trimmed = title?.trim();
  return trimmed ? `${trimmed} lesson` : "lesson";
}
