import "server-only";
import { and, eq, isNull, ne } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { getDb } from "@/lib/db";
import { lessonSessions, type LessonSession } from "@/lib/db/schema";
import { siteUrl } from "@/lib/email";
import {
  createRoom,
  deleteMeeting,
  RECORDING_RETENTION_DAYS,
  ROOM_GRACE_MINUTES,
} from "@/lib/whereby";

/**
 * Getting a lesson its video room, and taking it away again.
 *
 * One room per `lesson_sessions` row, one row for however many bookings sit on
 * it. Nothing else in the app creates a room: fulfilment calls in here after
 * its transaction has committed, the lesson page calls in here on every render
 * to heal a room that never arrived, and the cancel and reschedule actions call
 * the teardown. Keeping it in one place is what makes "idempotent" a property
 * of the system rather than a hope about three call sites.
 *
 * Two failures shaped everything below.
 *
 * The first is that room creation happens AFTER the money is already taken. A
 * throw here cannot roll back a payment; all it can do is turn a good booking
 * into a 500 and a provider retry. So nothing in this module throws, ever, and
 * every function that a webhook or a page render can reach returns a value the
 * caller can render instead.
 *
 * The second is that the post-commit hook can simply not run: the process can
 * be restarted between COMMIT and the Whereby call, and a REPLAYED webhook
 * returns `already_fulfilled`, which carries no lesson session id and therefore
 * can never reach the hook at all. That is why the lazy heal on the lesson page
 * is load bearing rather than belt and braces, and why the compare-and-set in
 * step 7 below is the real concurrency guard.
 */

/* ────────────────────────────────────────────────────────────────────────────
   Links
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * The relative path for a `<Link>`, or "" when there is no lesson.
 *
 * The empty string rather than "/lessons/" or a null: a legacy guest booking
 * from the retired single-tutor wizard has no session row, and a link to
 * "/lessons/" would be a 404 dressed up as an invitation. Callers test for
 * truthiness and simply leave the link out.
 */
export function lessonPath(lessonSessionId: string | null | undefined): string {
  return lessonSessionId ? `/lessons/${lessonSessionId}` : "";
}

/**
 * The absolute url, for emails and the calendar file's LOCATION line.
 *
 * `siteUrl()` has already stripped any trailing slash, so this cannot produce
 * the "//lessons/..." that some mail clients mangle.
 */
export function lessonUrl(lessonSessionId: string | null | undefined): string {
  return lessonSessionId ? `${siteUrl()}/lessons/${lessonSessionId}` : "";
}

/* ────────────────────────────────────────────────────────────────────────────
   Acquiring a room
   ──────────────────────────────────────────────────────────────────────────── */

export type EnsureRoomResult =
  | { status: "ready"; session: LessonSession; created: boolean }
  | { status: "cancelled"; session: LessonSession }
  | { status: "unavailable"; session: LessonSession | null; error: string };

const MS_PER_DAY = 86_400_000;

/**
 * The room for one lesson, creating it if this is the first time anybody asked.
 *
 * Idempotent and safe to call concurrently. The algorithm, in order, because
 * every step is there because of something that goes wrong without it:
 *
 *  3. A cancelled lesson never gets a room, not even on a healing read. The
 *     teardown has just deleted one; creating another on the next page view
 *     would hand a joinable door back to a lesson that is not happening.
 *  4. All three columns, not one. A half written row has to read as "no room",
 *     or the page would frame an empty src and the teacher would have no host
 *     door.
 *  5. A lesson whose room has already closed is left alone. Whereby refuses an
 *     endDate in the past, so asking would burn a request and log an error on
 *     every single view of every old lesson, forever.
 *  7. The compare-and-set. Two readers opening the page at the same instant
 *     each create a room at Whereby; exactly one of them can store it, and the
 *     loser deletes the room it made rather than leaving it orphaned there.
 */
export async function ensureLessonRoom(lessonSessionId: string): Promise<EnsureRoomResult> {
  try {
    const db = getDb();
    if (!db) {
      return { status: "unavailable", session: null, error: "The database is not configured." };
    }

    const [session] = await db
      .select()
      .from(lessonSessions)
      .where(eq(lessonSessions.id, lessonSessionId))
      .limit(1);

    if (!session) {
      return { status: "unavailable", session: null, error: "That lesson could not be found." };
    }

    if (session.status === "cancelled") return { status: "cancelled", session };

    if (session.wherebyMeetingId && session.roomUrl && session.hostRoomUrl) {
      return { status: "ready", session, created: false };
    }

    const closesAt = session.endsAt.getTime() + ROOM_GRACE_MINUTES * 60_000;
    if (closesAt <= Date.now()) {
      return { status: "unavailable", session, error: "This lesson has already finished." };
    }

    const room = await createRoom({
      lessonSessionId: session.id,
      startsAt: session.startsAt,
      endsAt: session.endsAt,
    });

    if (!room.ok) {
      console.error(`[lesson-room] could not create a room for ${session.id}: ${room.error}`);
      await audit({
        actorId: null,
        action: "lesson.room_failed",
        entityType: "lesson_session",
        entityId: session.id,
        detail: { error: room.error, status: room.status },
        /* A webhook, a scheduled job or a page render. Reading headers here
           would either throw outright or file Whereby's own address as though
           it were a person's. */
        request: "none",
      });
      return { status: "unavailable", session, error: room.error };
    }

    const [updated] = await db
      .update(lessonSessions)
      .set({
        wherebyMeetingId: room.data.meetingId,
        wherebyRoomName: room.data.roomName,
        roomUrl: room.data.roomUrl,
        hostRoomUrl: room.data.hostRoomUrl,
        /* Stamped the moment a room exists, rather than waiting for a recording
           webhook that may never arrive. The retention sweep needs a deadline
           for every lesson that could have been recorded, not only the ones
           Whereby got round to telling us about. */
        deleteAfter: new Date(session.endsAt.getTime() + RECORDING_RETENTION_DAYS * MS_PER_DAY),
        updatedAt: new Date(),
      })
      /*
       * The compare-and-set, and every clause in it is load bearing.
       *
       * `isNull(roomUrl)` is the concurrency guard. Without it this would be a
       * plain update, and two page views landing together would each overwrite
       * the other's room: the teacher would hold a url from one meeting and the
       * student a url from the other, and both would sit alone in a call. It is
       * keyed on the student door rather than on the meeting id because a
       * released room keeps its identifiers (see `releaseLessonRoom`), so the
       * urls are the columns that actually say "there is no door here".
       *
       * The other two clauses close the window this update sits at the end of.
       * Everything above was decided BEFORE a network call that can take ten
       * seconds, and a cancellation or a reschedule can land inside it. A
       * cancellation would otherwise attach a live, automatically recording
       * room to a lesson that is not happening, and nothing would ever take it
       * down: the teardown has already run and every later render stops at the
       * cancelled check. A reschedule would store a room whose `endDate` was
       * baked for the old end time. Failing the update instead sends both cases
       * down the loser path below, which deletes the room we just made.
       */
      .where(
        and(
          eq(lessonSessions.id, session.id),
          isNull(lessonSessions.roomUrl),
          ne(lessonSessions.status, "cancelled"),
          eq(lessonSessions.endsAt, session.endsAt),
        ),
      )
      .returning();

    if (updated) {
      await audit({
        actorId: null,
        action: "lesson.room_created",
        entityType: "lesson_session",
        entityId: session.id,
        detail: { simulated: room.data.simulated },
        request: "none",
      });
      return { status: "ready", session: updated, created: true };
    }

    /* Zero rows came back, so the row moved under us while Whereby was
       answering: another writer stored a room, or the lesson was cancelled or
       rescheduled. Either way the room we are holding must not be written, and
       must not be left behind at Whereby: an abandoned room is a real, open,
       automatically recording door with nothing in our database pointing at it,
       so nothing would ever delete it or its recording. */
    const discarded = await deleteMeeting(room.data.meetingId);
    if (!discarded.ok) {
      console.error(
        `[lesson-room] lost the race for ${session.id} and could not delete the room we made: ${discarded.error}`,
      );
    }

    const [winner] = await db
      .select()
      .from(lessonSessions)
      .where(eq(lessonSessions.id, session.id))
      .limit(1);

    if (!winner) {
      return { status: "unavailable", session, error: "That lesson could not be found." };
    }

    /* Re-tested rather than assumed. The update can fail because somebody else
       won the race, and it can equally fail because the lesson was cancelled
       while we waited, and those are different answers for the page to render. */
    if (winner.status === "cancelled") return { status: "cancelled", session: winner };

    /* The same three-column test as step 4, applied to whatever is actually on
       the row now. Reaching here without a whole room means the times moved and
       the replacement has not been provisioned yet, or the id was set by
       something other than this function; calling either "ready" would have the
       page frame an empty src. The next render heals it. */
    if (!winner.wherebyMeetingId || !winner.roomUrl || !winner.hostRoomUrl) {
      return {
        status: "unavailable",
        session: winner,
        error: "This lesson has a room recorded against it that we cannot read.",
      };
    }

    return { status: "ready", session: winner, created: false };
  } catch (error) {
    /* Never throws. The two callers are a page render for a lesson somebody has
       already paid for and a webhook that has already taken the money, and an
       exception in either one is a worse outcome than a lesson page saying the
       room is not ready yet. */
    console.error(`[lesson-room] ensureLessonRoom failed for ${lessonSessionId}:`, error);
    return {
      status: "unavailable",
      session: null,
      error: "The lesson room could not be set up just now.",
    };
  }
}

/* ────────────────────────────────────────────────────────────────────────────
   Giving a room back
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Shuts the doors on a cancelled or moved lesson, then deletes the room.
 *
 * The order is: read the id, clear the urls, only then call Whereby. The clear
 * has to come before the network call, because a delete that fails or times out
 * would otherwise leave a live, joinable url on a row that pages are still
 * rendering, and a student could walk into a lesson that is not happening.
 * Doing it this way round, the worst case is an orphan room at Whereby whose
 * address nobody holds, and which expires on its own.
 *
 * Only the two urls are cleared. `whereby_meeting_id` and `whereby_room_name`
 * stay, and they are the whole reason a recording of a cancelled lesson is
 * still ours to delete: they are the ONLY keys `resolveLessonSession` can match
 * an incoming webhook on. A lesson can be cancelled after it has run, because
 * the cancellation policy lets a teacher close out a no-show at any time, and
 * cloud recording starts by itself the moment the first person arrives. Wiping
 * the identifiers here would mean the `recording.ready` event that lands a few
 * minutes later resolves to nothing, `recording_id` stays null forever, the
 * retention sweep never sees the row, and a recording of a child sits in
 * Whereby's store indefinitely while every screen we own says there is none.
 *
 * The urls are what a person can walk through; the identifiers are how we clean
 * up after them. Those are not the same thing and they are not cleared together.
 *
 * Never throws. It is called after a transaction that has already committed the
 * cancellation, in the same swallow-and-log style as the Stripe refund sitting
 * beside it in `cancelBookingAction`.
 */
export async function releaseLessonRoom(
  lessonSessionId: string,
  reason: "cancelled" | "rescheduled",
): Promise<void> {
  try {
    const db = getDb();
    if (!db) return;

    /* Read first: Postgres RETURNING on an UPDATE hands back the NEW row, which
       would be the nulls we are about to write. */
    const [before] = await db
      .select({ meetingId: lessonSessions.wherebyMeetingId })
      .from(lessonSessions)
      .where(eq(lessonSessions.id, lessonSessionId))
      .limit(1);

    if (!before) return;

    await db
      .update(lessonSessions)
      .set({
        roomUrl: null,
        hostRoomUrl: null,
        updatedAt: new Date(),
      })
      .where(eq(lessonSessions.id, lessonSessionId));

    /* Nothing was attached, so there is nothing to delete and nothing worth an
       audit row: a cancellation that arrives before the room was ever created
       is a normal thing, not an event. */
    if (!before.meetingId) return;

    const removed = await deleteMeeting(before.meetingId);
    if (!removed.ok) {
      console.error(
        `[lesson-room] could not delete the meeting for ${lessonSessionId}: ${removed.error}`,
      );
    }

    await audit({
      actorId: null,
      action: "lesson.room_released",
      entityType: "lesson_session",
      entityId: lessonSessionId,
      /* `deleted` records what actually happened at Whereby rather than what we
         intended, so a room left standing because the api key was missing is
         answerable from the log instead of invisible in it. */
      detail: { reason, meetingId: before.meetingId, deleted: removed.ok },
      request: "none",
    });
  } catch (error) {
    console.error(`[lesson-room] releaseLessonRoom failed for ${lessonSessionId}:`, error);
  }
}

/**
 * Deletes a meeting whose row has already let go of it.
 *
 * The reschedule action clears the room columns inside its own transaction,
 * because the new times have to land with the old room in the same commit. By
 * the time it can safely make a network call the id is only in a local
 * variable, so this takes the id rather than the session.
 */
export async function discardLessonRoom(meetingId: string | null | undefined): Promise<void> {
  if (!meetingId) return;
  try {
    const removed = await deleteMeeting(meetingId);
    if (!removed.ok) {
      console.error(`[lesson-room] could not delete the old meeting ${meetingId}: ${removed.error}`);
    }
  } catch (error) {
    console.error(`[lesson-room] discardLessonRoom failed for ${meetingId}:`, error);
  }
}
