import "server-only";

import { and, asc, eq, gt, inArray, isNotNull, isNull, lt, lte, notExists, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { getDb, type Db } from "@/lib/db";
import { auditLog, lessonSessions, teacherProfiles } from "@/lib/db/schema";
import { sendNotificationEmail, siteUrl } from "@/lib/email";
import { isValidTimezone } from "@/lib/booking/timezones";
import { deleteRecording, isSimulatedRoom, RECORDING_RETENTION_DAYS, ROOM_GRACE_MINUTES } from "@/lib/whereby";

/**
 * Recording state, retention, and the alert for a lesson that has none.
 *
 * A recording of a child in a lesson is the most sensitive thing this system
 * holds, so the two rules the client signed off are absolute: it is deleted
 * thirty days after the lesson unless somebody has put a hold on it, and an
 * admin is told once when a lesson finishes without one. Both live here, in one
 * file, so the definition of "due for deletion" cannot drift away from the
 * definition of "missing".
 *
 * Nothing in this module throws. It is driven by a webhook and by a scheduled
 * job: the first would turn an exception into an endless provider retry, and
 * the second has nobody to catch it, so a failed sweep would surface only as an
 * unhandled rejection in a log nobody reads.
 */

/** The action name that makes `audit_log` the idempotency record for alerts. */
const MISSING_RECORDING_ACTION = "lesson.recording_missing";

/**
 * How long after a lesson we wait before calling a missing recording missing.
 *
 * Whereby uploads and processes a cloud recording after the room empties, and
 * the "available" webhook can lag the lesson by a good while. Alerting on the
 * stroke of the end time would mean an admin email for every lesson that simply
 * has not finished uploading yet, which trains people to ignore the alert that
 * matters.
 */
const RECORDING_PROCESSING_GRACE_MINUTES = 60;

/**
 * How far back the alert looks.
 *
 * The alert is for acting on, not for archaeology. A window means that turning
 * the job on for the first time, or fixing a long-broken webhook secret, sends
 * a handful of emails rather than one per lesson since launch.
 */
const MISSING_RECORDING_LOOKBACK_DAYS = 7;

/**
 * Rows one run will touch.
 *
 * Each deletion is a network round trip, and the job holds a Node process that
 * is also serving the site. A cap keeps one night's sweep to a bounded piece of
 * work; whatever is left is still due tomorrow, and the query has no state to
 * lose by stopping early.
 */
const MAX_PER_RUN = 200;

const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

/* ────────────────────────────────────────────────────────────────────────────
   Recording events from the webhook
   ──────────────────────────────────────────────────────────────────────────── */

export type RecordingEventInput = {
  lessonSessionId: string;
  recordingId: string | null;
  status: "started" | "available" | "failed";
  at: Date;
};

/** `coalesce(column, value)`, so a value we already hold is never replaced. */
function keepExisting(column: typeof lessonSessions.recordingId, value: string) {
  return sql<string>`coalesce(${column}, ${value}::text)`;
}

/**
 * Records what Whereby said about a recording.
 *
 * One UPDATE per event, and every field that must not be overwritten is written
 * through `coalesce` rather than read first and set afterwards. That is not
 * micro-optimisation: a read-then-write leaves a window between the two
 * statements, and recording webhooks arrive in bursts and out of order, so the
 * window is real. Doing it in the statement means the database decides, once.
 *
 * `recordingDeletedAt` is never touched here. A recording the retention sweep
 * has already destroyed must not be resurrected into "available" by a webhook
 * that was sitting in a retry queue.
 */
export async function recordRecordingEvent(input: RecordingEventInput): Promise<void> {
  const db = getDb();
  if (!db) return;

  const recordingId = input.recordingId?.trim() || null;
  const now = new Date();

  try {
    if (input.status === "started") {
      await db
        .update(lessonSessions)
        .set({
          recordingStatus: "recording",
          ...(recordingId ? { recordingId: keepExisting(lessonSessions.recordingId, recordingId) } : {}),
          updatedAt: now,
        })
        .where(eq(lessonSessions.id, input.lessonSessionId));
      return;
    }

    if (input.status === "available") {
      await db
        .update(lessonSessions)
        .set({
          recordingStatus: "available",
          ...(recordingId ? { recordingId: keepExisting(lessonSessions.recordingId, recordingId) } : {}),
          recordingAvailableAt: sql`coalesce(${lessonSessions.recordingAvailableAt}, ${input.at.toISOString()}::timestamptz)`,
          /* Room creation already stamps a deadline, so this is the belt to that
             braces: a session whose room predates the stamp, or whose stamp was
             cleared by a reschedule, still gets one the moment a recording
             exists. Derived from the lesson end rather than from now, so a late
             webhook cannot extend retention past thirty days after the lesson. */
          deleteAfter: sql`coalesce(${lessonSessions.deleteAfter}, ${lessonSessions.endsAt} + make_interval(days => ${RECORDING_RETENTION_DAYS}::int))`,
          updatedAt: now,
        })
        .where(eq(lessonSessions.id, input.lessonSessionId));
      return;
    }

    /* A failure says the recording did not happen. It says nothing about an id
       we may already hold from an earlier attempt, so the id is left alone. */
    await db
      .update(lessonSessions)
      .set({ recordingStatus: "failed", updatedAt: now })
      .where(eq(lessonSessions.id, input.lessonSessionId));
  } catch (error) {
    console.error(
      `[recordings] could not record a ${input.status} event for session ${input.lessonSessionId}:`,
      error,
    );
  }
}

/* ────────────────────────────────────────────────────────────────────────────
   The nightly sweep
   ──────────────────────────────────────────────────────────────────────────── */

export type RetentionRunResult = {
  /** lesson_sessions moved from scheduled/live to completed this run. */
  completed: number;
  /** Recordings deleted at Whereby and stamped recordingDeletedAt. */
  deleted: number;
  /** Deletions Whereby refused. Left alone for the next run. */
  failed: number;
  /** Due for deletion but exempt because hold = true. */
  held: number;
  /** Finished lessons with no recording that raised a first-time alert. */
  missingAlerts: number;
};

/**
 * The nightly job. Safe to run twice in the same minute, and never throws.
 *
 * The three stages are independent and each is caught on its own. A Whereby
 * outage must not stop lessons being marked finished, and a mail failure must
 * not stop recordings being deleted on the day they are due.
 */
export async function runRecordingRetention(now: Date = new Date()): Promise<RetentionRunResult> {
  const result: RetentionRunResult = {
    completed: 0,
    deleted: 0,
    failed: 0,
    held: 0,
    missingAlerts: 0,
  };

  const db = getDb();
  if (!db) return result;

  try {
    result.completed = await markFinishedLessons(db, now);
  } catch (error) {
    console.error("[retention] could not mark finished lessons:", error);
  }

  try {
    const swept = await sweepDueRecordings(db, now);
    result.deleted = swept.deleted;
    result.failed = swept.failed;
    result.held = swept.held;
  } catch (error) {
    console.error("[retention] the deletion sweep failed:", error);
  }

  try {
    result.missingAlerts = await alertMissingRecordings(db, now);
  } catch (error) {
    console.error("[retention] the missing-recording alert failed:", error);
  }

  return result;
}

/**
 * Derives "this lesson is over".
 *
 * Nothing else in the repo has ever written `lesson_sessions.status`, so this
 * is the first writer of `completed` and the only definition of finished. The
 * threshold is the room's own grace period: a lesson is over when the door has
 * closed behind it, not when the timetable said it would end.
 *
 * `live` is deliberately still nobody's job. It would have to come from the
 * attendance webhook, and a status that says "in progress" while the webhook
 * secret is missing is worse than no status at all.
 */
async function markFinishedLessons(db: Db, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - ROOM_GRACE_MINUTES * MINUTE_MS);

  const rows = await db
    .update(lessonSessions)
    .set({ status: "completed", updatedAt: now })
    .where(
      and(inArray(lessonSessions.status, ["scheduled", "live"]), lt(lessonSessions.endsAt, cutoff)),
    )
    .returning({ id: lessonSessions.id });

  return rows.length;
}

/**
 * Deletes every recording whose thirty days are up.
 *
 * A hold is absolute. It is the flag an admin sets when a recording is part of
 * a safeguarding matter or a complaint, and the whole point of it is that the
 * clock stops.
 *
 * The hold is a WHERE clause rather than a test inside the loop, and that is
 * not tidiness. `MAX_PER_RUN` caps the batch, a held row never stops matching
 * the due predicate because nothing about a hold changes any of the columns it
 * reads, and the batch had no ORDER BY: enough accumulated holds and every
 * night's run would come back full of rows it must skip, delete nothing, and go
 * on deleting nothing, silently, while the thirty day promise quietly stopped
 * being kept. Filtering in the query means the cap only ever budgets rows the
 * sweep can act on, and the oldest deadline is always served first.
 *
 * `recordingDeletedAt` is stamped only when Whereby confirmed the deletion.
 * Stamping it on a failure would make every later run skip a recording that is
 * still sitting in Whereby's store, which is the one outcome this job exists to
 * prevent.
 */
async function sweepDueRecordings(
  db: Db,
  now: Date,
): Promise<{ deleted: number; failed: number; held: number }> {
  /* Written once and used twice, so the batch and the held count can never
     describe different sets of lessons. */
  const dueForDeletion = and(
    isNotNull(lessonSessions.recordingId),
    isNull(lessonSessions.recordingDeletedAt),
    isNotNull(lessonSessions.deleteAfter),
    lte(lessonSessions.deleteAfter, now),
  );

  const [heldRow] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(lessonSessions)
    .where(and(dueForDeletion, eq(lessonSessions.hold, true)));

  const due = await db
    .select({
      id: lessonSessions.id,
      recordingId: lessonSessions.recordingId,
    })
    .from(lessonSessions)
    .where(and(dueForDeletion, eq(lessonSessions.hold, false)))
    /* Oldest deadline first. Without an order the cap picks an arbitrary
       batch, so a backlog larger than MAX_PER_RUN could keep re-serving the
       same rows and leave the oldest recordings sitting there indefinitely. */
    .orderBy(asc(lessonSessions.deleteAfter))
    .limit(MAX_PER_RUN);

  let deleted = 0;
  let failed = 0;
  let held = heldRow?.n ?? 0;

  for (const row of due) {
    /* Narrowing only. The query already refuses nulls; TypeScript cannot see
       that an `isNotNull` predicate constrains the selected column. */
    if (!row.recordingId) continue;

    /*
     * Re-read immediately before the irreversible bit.
     *
     * Each deletion is a network round trip with a ten second timeout, so a run
     * with a real backlog stays alive for minutes, and the batch above is a
     * snapshot from the start of it. An admin who hears about a complaint at
     * 03:19 and presses "Keep this recording" would otherwise be too late: the
     * sweep would reach that row still holding the value it read at 03:17 and
     * permanently delete the recording the hold existed to preserve. This
     * narrows that window from the length of the whole run to a single query,
     * which is as close as this gets without a lock nothing else takes.
     */
    const [fresh] = await db
      .select({ hold: lessonSessions.hold, deletedAt: lessonSessions.recordingDeletedAt })
      .from(lessonSessions)
      .where(eq(lessonSessions.id, row.id))
      .limit(1);

    if (!fresh || fresh.deletedAt) continue;
    if (fresh.hold) {
      held += 1;
      continue;
    }

    const outcome = await deleteRecording(row.recordingId);
    if (!outcome.ok) {
      failed += 1;
      console.error(`[retention] Whereby refused to delete recording for session ${row.id}: ${outcome.error}`);
      continue;
    }

    await db
      .update(lessonSessions)
      .set({ recordingDeletedAt: new Date(), recordingStatus: "deleted", updatedAt: new Date() })
      .where(and(eq(lessonSessions.id, row.id), isNull(lessonSessions.recordingDeletedAt)));

    await audit({
      actorId: null,
      action: "lesson.recording_deleted",
      entityType: "lesson_session",
      entityId: row.id,
      detail: { recordingId: row.recordingId, reason: "retention", retentionDays: RECORDING_RETENTION_DAYS },
      /* A scheduled job has no request. The default would call `headers()`,
         which throws outside a request scope, and audit swallows it: the row
         would be silently lost. */
      request: "none",
    });

    deleted += 1;
  }

  return { deleted, failed, held };
}

/**
 * Tells an admin, once, that a finished lesson has no recording.
 *
 * There is no "alert sent" column and there is deliberately not going to be
 * one. `audit_log` already answers "has this been dealt with", the alert is a
 * thing that happened rather than a state of the lesson, and a NOT EXISTS
 * against it is what stops a nightly job emailing the same gap forever.
 *
 * A lesson that never had a room is excluded: that is a provisioning fault with
 * its own audit action (`lesson.room_failed`), and reporting it as a
 * safeguarding gap would point whoever reads the alert at the wrong problem.
 */
async function alertMissingRecordings(db: Db, now: Date): Promise<number> {
  const recipient = adminAlertRecipient();
  if (!recipient) {
    console.warn("[retention] no ADMIN_ALERT_EMAIL or EMAIL_FROM, so missing-recording alerts cannot be sent.");
    return 0;
  }

  const graceCutoff = new Date(now.getTime() - RECORDING_PROCESSING_GRACE_MINUTES * MINUTE_MS);
  const lookback = new Date(now.getTime() - MISSING_RECORDING_LOOKBACK_DAYS * DAY_MS);

  const candidates = await db
    .select({
      id: lessonSessions.id,
      startsAt: lessonSessions.startsAt,
      endsAt: lessonSessions.endsAt,
      meetingId: lessonSessions.wherebyMeetingId,
      teacherName: teacherProfiles.displayName,
      teacherTimezone: teacherProfiles.timezone,
    })
    .from(lessonSessions)
    .leftJoin(teacherProfiles, eq(lessonSessions.teacherProfileId, teacherProfiles.id))
    .where(
      and(
        eq(lessonSessions.status, "completed"),
        isNull(lessonSessions.recordingId),
        isNotNull(lessonSessions.wherebyMeetingId),
        lt(lessonSessions.endsAt, graceCutoff),
        gt(lessonSessions.endsAt, lookback),
        notExists(
          db
            .select({ one: sql`1` })
            .from(auditLog)
            .where(
              and(
                eq(auditLog.action, MISSING_RECORDING_ACTION),
                eq(auditLog.entityType, "lesson_session"),
                eq(auditLog.entityId, sql`${lessonSessions.id}::text`),
              ),
            ),
        ),
      ),
    )
    .limit(MAX_PER_RUN);

  let sent = 0;

  for (const row of candidates) {
    /* A keyless install has no recordings by design. Emailing an admin every
       night about a stand-in room would make the alert worthless on the one
       machine a developer actually reads mail on. */
    if (isSimulatedRoom(row.meetingId)) continue;

    const zone = row.teacherTimezone && isValidTimezone(row.teacherTimezone) ? row.teacherTimezone : "UTC";
    const teacher = row.teacherName ?? "a teacher";

    const result = await sendNotificationEmail({
      to: recipient,
      subject: "A finished lesson has no recording",
      heading: "A finished lesson has no recording",
      lines: [
        `The lesson with ${teacher} on ${whenLabel(row.startsAt, zone)} has finished, and no recording was stored for it.`,
        "Recording starts by itself when the first person joins, so this usually means nobody joined, or the recording failed after the room was made.",
        "Please open the lesson, check who attended, and follow up with the teacher if the lesson did go ahead.",
        `Times above are shown in ${zone}.`,
      ],
      action: { href: `${siteUrl()}/admin/sessions/${row.id}`, label: "Open the lesson in admin" },
    });

    if (!result.ok) {
      console.error(`[retention] could not send the missing-recording alert for session ${row.id}: ${result.error}`);
      continue;
    }

    /* Written after the send, and treated as sent even when Resend is not
       configured and the send was a logged no-op. The alternative is a keyless
       install re-sending the same alert every night forever, and the console
       line it printed is the record on that machine. */
    await audit({
      actorId: null,
      action: MISSING_RECORDING_ACTION,
      entityType: "lesson_session",
      entityId: row.id,
      detail: { endsAt: row.endsAt.toISOString(), notified: recipient },
      request: "none",
    });

    sent += 1;
  }

  return sent;
}

/* ── Small helpers, local to this module ─────────────────────────────────── */

/**
 * Where an alert goes.
 *
 * EMAIL_FROM is the documented fallback, and it is often written as
 * `Lemon Learning <hello@example.com>`. Handing that whole string to Resend as
 * a recipient works in some clients and is rejected in others, so the address
 * is pulled out of the angle brackets when they are there.
 */
function adminAlertRecipient(): string | null {
  const explicit = process.env.ADMIN_ALERT_EMAIL?.trim();
  if (explicit) return explicit;

  const from = process.env.EMAIL_FROM?.trim();
  if (!from) return null;

  const bracketed = /<([^>]+)>/.exec(from);
  return (bracketed?.[1] ?? from).trim() || null;
}

/**
 * A lesson instant in a named zone.
 *
 * `Intl.DateTimeFormat` with an explicit `timeZone`, never `toZonedTime`: the
 * reason is written out at src/lib/booking/timezones.ts:15-31, and it bites
 * hardest in exactly this kind of code, which runs on a server whose own zone
 * has nothing to do with the lesson.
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
