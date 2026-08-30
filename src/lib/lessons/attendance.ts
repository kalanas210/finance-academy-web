import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";

import { getDb, type Db, type DbTx } from "@/lib/db";
import {
  bookings,
  lessonSessionParticipants,
  lessonSessions,
  teacherProfiles,
} from "@/lib/db/schema";
import type { LessonSessionStatusValue } from "@/lib/lessons/queries";

/**
 * Attendance, written from the Whereby webhook and from nowhere else.
 *
 * Whereby tells us two things about a lesson: somebody arrived, and somebody
 * left. Neither message is reliable on its own. They can be delivered twice,
 * they can arrive out of order (a leave before its own join is routine when two
 * deliveries race), and a leave may carry no metadata at all. What is
 * dependable is `clientId`: Whereby issues a fresh one per join, so it is the
 * key that pairs one arrival with one departure.
 *
 * The table's own comment sets the shape: one row per join interval, so a
 * student whose connection drops and comes back reads as two intervals rather
 * than one overwritten one. Everything below exists to keep that true in the
 * face of duplicate and out-of-order delivery.
 *
 * Neither writer touches `lesson_sessions.status`, and neither writes an audit
 * row. The attendance rows are the record; a second copy of them in
 * `audit_log`, written by a machine on a schedule nobody controls, would be
 * noise in the table an admin reads to answer questions about people.
 */

/* ────────────────────────────────────────────────────────────────────────────
   Resolving a webhook back to one of our lessons
   ──────────────────────────────────────────────────────────────────────────── */

export type ResolvedLessonSession = {
  id: string;
  startsAt: Date;
  endsAt: Date;
  status: LessonSessionStatusValue;
};

/**
 * Whereby's room name is stored with whatever leading slash Whereby gave us
 * ("/lemon-abc123"), but the webhook payload has not always agreed with itself
 * about that slash across versions of the API. Matching on both spellings costs
 * one extra value in an IN list and removes a whole class of "attendance
 * silently stopped working" that nothing in the logs would explain.
 */
function roomNameVariants(value: string | null | undefined): string[] {
  const name = typeof value === "string" ? value.trim() : "";
  if (!name) return [];
  const bare = name.startsWith("/") ? name.slice(1) : name;
  if (!bare) return [];
  return Array.from(new Set([name, bare, `/${bare}`]));
}

function trimmed(value: string | null | undefined): string | null {
  const text = typeof value === "string" ? value.trim() : "";
  return text.length > 0 ? text : null;
}

/**
 * Maps an incoming event back to the lesson it belongs to.
 *
 * Room name first, meeting id second. Both are stored, but the room name is
 * what every client-level event carries, while the meeting id is the one the
 * recording events tend to be keyed on.
 *
 * Null is an ordinary answer, not a failure. A room we do not recognise is
 * usually a room somebody created by hand in the Whereby dashboard, and the
 * webhook route answers 200 either way: making Whereby retry forever cannot
 * turn an unknown room into one of ours.
 */
export async function resolveLessonSession(input: {
  roomName?: string | null;
  meetingId?: string | null;
}): Promise<ResolvedLessonSession | null> {
  const db = getDb();
  if (!db) return null;

  const columns = {
    id: lessonSessions.id,
    startsAt: lessonSessions.startsAt,
    endsAt: lessonSessions.endsAt,
    status: lessonSessions.status,
  };

  const names = roomNameVariants(input.roomName);
  if (names.length > 0) {
    const [row] = await db
      .select(columns)
      .from(lessonSessions)
      .where(inArray(lessonSessions.wherebyRoomName, names))
      .limit(1);
    if (row) return row;
  }

  const meetingId = trimmed(input.meetingId);
  if (meetingId) {
    const [row] = await db
      .select(columns)
      .from(lessonSessions)
      .where(eq(lessonSessions.wherebyMeetingId, meetingId))
      .limit(1);
    if (row) return row;
  }

  return null;
}

/* ────────────────────────────────────────────────────────────────────────────
   Join and leave
   ──────────────────────────────────────────────────────────────────────────── */

export type AttendanceJoin = {
  lessonSessionId: string;
  /** Whereby's client id. Fresh per join, so it pairs exactly one interval. */
  clientId: string;
  /**
   * The user id the client CLAIMED, from `parseViewerMetadata`. Null when the
   * client joined without metadata. Never written as given: `resolveIdentity`
   * checks it against the people actually on this lesson first.
   */
  userId: string | null;
  /** Claimed, and likewise replaced by what the lookup says. */
  role: "student" | "teacher" | "admin";
  displayName: string | null;
  at: Date;
};

export type AttendanceLeave = {
  lessonSessionId: string;
  clientId: string;
  at: Date;
  /** Present only when the left event still carried metadata. */
  userId?: string | null;
  role?: "student" | "teacher" | "admin" | null;
  displayName?: string | null;
};

type ParticipantRow = typeof lessonSessionParticipants.$inferSelect;
type ParticipantPatch = Partial<typeof lessonSessionParticipants.$inferInsert>;

type IdentityEvent = {
  userId?: string | null;
  role?: "student" | "teacher" | "admin" | null;
  displayName?: string | null;
};

/* ────────────────────────────────────────────────────────────────────────────
   Who this actually was
   ──────────────────────────────────────────────────────────────────────────── */

type ResolvedIdentity = {
  userId: string | null;
  role: "student" | "teacher" | "admin";
  displayName: string | null;
};

/**
 * Turns the identity a client CLAIMED into the identity we are willing to
 * record.
 *
 * The claim arrives in the `metadata` parameter on the room url. That url is
 * rendered into the lesson page as an iframe src and as a copyable link, so it
 * is in view-source, and a student can open the room again with any user id and
 * any role they care to type. `parseViewerMetadata` checks the SHAPE of the
 * claim and nothing else, which is all it can do from a string.
 *
 * Two things go wrong if the claim is written straight to the row.
 *
 * The forged one: `lesson_session_participants` is the record an admin reads to
 * answer "did this lesson happen, and who was in it", and it would be recording
 * that somebody else attended, with a Teacher label if the claim asked for one.
 *
 * The quieter one, which needs no knowledge of anybody else's id: `user_id`
 * carries a foreign key to `user`, so a made-up id raises 23503, rolls the
 * whole transaction back, and the catch in the caller swallows it. The
 * participant then does not appear in the roster at all. Somebody was
 * demonstrably in a recorded lesson with a child and the attendance record
 * shows nobody, which is worse than the forgery.
 *
 * So the claim is checked against the people who are genuinely on this lesson:
 * a student with a booking on it, or the teacher behind its profile. Anything
 * else is recorded as an unidentified participant rather than as the person it
 * claimed to be, and the row still gets written. An admin never resolves here,
 * because the lesson page hands an admin no join url at all: an "admin" claim
 * is by definition not one we issued.
 *
 * The role comes out of the same lookup rather than out of the payload, so a
 * label on an attendance row can no longer be chosen by the person it labels.
 */
async function resolveIdentity(
  db: Db,
  lessonSessionId: string,
  claim: IdentityEvent,
): Promise<ResolvedIdentity> {
  const displayName = claim.displayName ?? null;
  const claimed = typeof claim.userId === "string" ? claim.userId.trim() : "";
  if (!claimed) return { userId: null, role: "student", displayName };

  const [asStudent] = await db
    .select({ id: bookings.id })
    .from(bookings)
    .where(
      and(eq(bookings.lessonSessionId, lessonSessionId), eq(bookings.studentId, claimed)),
    )
    .limit(1);

  /* Any booking status, matching `lessonForViewer`: a student whose seat was
     later cancelled and who was in the room before it happened is still the
     person who was in the room. */
  if (asStudent) return { userId: claimed, role: "student", displayName };

  const [asTeacher] = await db
    .select({ id: teacherProfiles.id })
    .from(lessonSessions)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, lessonSessions.teacherProfileId))
    .where(and(eq(lessonSessions.id, lessonSessionId), eq(teacherProfiles.userId, claimed)))
    .limit(1);

  if (asTeacher) return { userId: claimed, role: "teacher", displayName };

  console.warn(
    `[attendance] a join on session ${lessonSessionId} claimed an identity that is not on this lesson; recording it as unidentified.`,
  );
  return { userId: null, role: "student", displayName };
}

/**
 * Serialises every join and leave for one lesson.
 *
 * A transaction-scoped advisory lock, so it is released by COMMIT or ROLLBACK
 * whatever happens and there is no unlock to forget. Without it, a duplicate
 * delivery and a genuine second interval can interleave between the read and
 * the write and produce two half-written rows: one with a join and no leave,
 * one with a leave and no join, for what was actually a single visit.
 *
 * The alternative was a unique index on (lesson_session_id, client_id) and a
 * conflict-based upsert, which needs a migration and, worse, contradicts the
 * table's own design: a client id is unique per join, but a row per interval is
 * the thing we are trying to keep possible, not prevent.
 */
async function lockSession(tx: DbTx, lessonSessionId: string): Promise<void> {
  /* hashtextextended gives the bigint pg_advisory_xact_lock wants from a uuid
     string. The cast is explicit because a bare parameter arrives as `unknown`
     and Postgres cannot then pick between the function's overloads. */
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${lessonSessionId}::text, 0))`);
}

/**
 * Every interval recorded for this client on this lesson, newest first.
 *
 * Takes `DbTx` rather than `DbOrTx` on purpose. Reading these rows outside the
 * transaction that holds the advisory lock is exactly the race the lock exists
 * to close, so the type is the thing that stops a future caller doing it.
 */
async function readIntervals(
  tx: DbTx,
  lessonSessionId: string,
  clientId: string,
): Promise<ParticipantRow[]> {
  return tx
    .select()
    .from(lessonSessionParticipants)
    .where(
      and(
        eq(lessonSessionParticipants.lessonSessionId, lessonSessionId),
        eq(lessonSessionParticipants.clientId, clientId),
      ),
    )
    .orderBy(desc(lessonSessionParticipants.createdAt));
}

function sameInstant(stored: Date | null, at: Date): boolean {
  return stored !== null && stored.getTime() === at.getTime();
}

/**
 * What of the participant's identity is worth writing back.
 *
 * `userId` and `displayName` are filled only when we hold nothing. A later
 * event never overwrites an identity we already recorded: the first event that
 * carried metadata is the one we issued to a signed-in reader, and a subsequent
 * anonymous delivery knowing less is not new information.
 *
 * `role` is different, and only `recordJoin` passes `trustRole`. By the time a
 * patch is built the role has already been through `resolveIdentity` and states
 * how this person is related to this lesson in our own tables, so a join may
 * correct the "student" an orphan leave had to guess. A leave still never
 * changes a role: the two events resolve to the same answer, so letting the
 * later one write it would only add a way for them to disagree.
 */
function identityPatch(
  row: ParticipantRow,
  event: IdentityEvent,
  trustRole: boolean,
): ParticipantPatch {
  const patch: ParticipantPatch = {};
  if (row.userId === null && event.userId) patch.userId = event.userId;
  if (row.displayName === null && event.displayName) patch.displayName = event.displayName;
  if (trustRole && event.role && row.role !== event.role) patch.role = event.role;
  return patch;
}

/** Writes a patch, or does nothing at all when there is nothing to change. */
async function applyPatch(
  tx: DbTx,
  row: ParticipantRow,
  patch: ParticipantPatch,
): Promise<void> {
  if (Object.keys(patch).length === 0) return;
  await tx
    .update(lessonSessionParticipants)
    .set(patch)
    .where(eq(lessonSessionParticipants.id, row.id));
}

/**
 * Records somebody arriving.
 *
 * Four cases, in this order, and the order is the whole design:
 *
 *  0. The same instant is already stored as a join. This is a duplicate
 *     delivery. Take any identity it carries and stop.
 *  1. There is an open interval (no leave yet). Either the leave arrived first
 *     and created the row, in which case this is its missing join, or the join
 *     is being retried with a slightly different clock reading. Whereby issues
 *     a new client id per join, so the same client id at a different instant is
 *     never a second visit; keeping the earlier of the two can only ever
 *     under-report attendance, which is the safe direction to be wrong in.
 *  2. There is a row with no join that a leave closed before this arrived, and
 *     this join sits at or before that leave. It belongs to that interval.
 *  3. Otherwise this really is a new interval. Insert one.
 *
 * Never throws. It is called from a webhook handler that has already decided to
 * answer 200, and an exception here would turn a recorded lesson into an
 * endless provider retry.
 */
export async function recordJoin(event: AttendanceJoin): Promise<void> {
  const db = getDb();
  if (!db) return;

  try {
    /* Outside the transaction on purpose. It reads bookings and teacher
       profiles, neither of which the advisory lock is protecting, and holding
       a lock over reads that do not need it only widens the window in which a
       second delivery for the same lesson waits. */
    const identity = await resolveIdentity(db, event.lessonSessionId, event);

    await db.transaction(async (tx) => {
      await lockSession(tx, event.lessonSessionId);
      const rows = await readIntervals(tx, event.lessonSessionId, event.clientId);

      const duplicate = rows.find((row) => sameInstant(row.joinedAt, event.at));
      if (duplicate) {
        await applyPatch(tx, duplicate, identityPatch(duplicate, identity, true));
        return;
      }

      const open = rows.find((row) => row.leftAt === null);
      if (open) {
        const joinedAt =
          open.joinedAt === null
            ? event.at
            : new Date(Math.min(open.joinedAt.getTime(), event.at.getTime()));
        await applyPatch(tx, open, { ...identityPatch(open, identity, true), joinedAt });
        return;
      }

      const orphan = rows.find(
        (row) =>
          row.joinedAt === null &&
          (row.leftAt === null || event.at.getTime() <= row.leftAt.getTime()),
      );
      if (orphan) {
        await applyPatch(tx, orphan, {
          ...identityPatch(orphan, identity, true),
          joinedAt: event.at,
        });
        return;
      }

      await tx.insert(lessonSessionParticipants).values({
        lessonSessionId: event.lessonSessionId,
        clientId: event.clientId,
        userId: identity.userId,
        role: identity.role,
        displayName: identity.displayName,
        joinedAt: event.at,
        leftAt: null,
      });
    });
  } catch (error) {
    console.error(`[attendance] join failed for session ${event.lessonSessionId}:`, error);
  }
}

/**
 * Records somebody leaving.
 *
 * Three cases:
 *
 *  0. The same instant is already stored as a leave. Duplicate delivery.
 *  1. There is an open interval. Close it, unless the leave sits before its own
 *     join, which means this is a stale delivery for an interval that has
 *     already been closed and reopened. Guessing there would fabricate a
 *     negative duration, so it is logged and dropped.
 *  2. Otherwise the leave has overtaken its join. Insert the interval with the
 *     join still missing; step 2 of `recordJoin` fills it in when it turns up.
 *     `role` is NOT NULL, so an orphan needs a value: "student" is the safe
 *     guess, and the join that follows corrects it from real metadata.
 *
 * Never throws, for the same reason as `recordJoin`.
 */
export async function recordLeave(event: AttendanceLeave): Promise<void> {
  const db = getDb();
  if (!db) return;

  try {
    /* The same check as the join. A leave's metadata is exactly as forgeable as
       a join's, and an orphan leave inserts a row of its own. */
    const identity = await resolveIdentity(db, event.lessonSessionId, event);

    await db.transaction(async (tx) => {
      await lockSession(tx, event.lessonSessionId);
      const rows = await readIntervals(tx, event.lessonSessionId, event.clientId);

      const duplicate = rows.find((row) => sameInstant(row.leftAt, event.at));
      if (duplicate) {
        await applyPatch(tx, duplicate, identityPatch(duplicate, identity, false));
        return;
      }

      const open = rows.find((row) => row.leftAt === null);
      if (open) {
        if (open.joinedAt !== null && event.at.getTime() < open.joinedAt.getTime()) {
          console.warn(
            `[attendance] ignoring a leave that predates its join on session ${event.lessonSessionId}, client ${event.clientId}`,
          );
          return;
        }
        await applyPatch(tx, open, { ...identityPatch(open, identity, false), leftAt: event.at });
        return;
      }

      await tx.insert(lessonSessionParticipants).values({
        lessonSessionId: event.lessonSessionId,
        clientId: event.clientId,
        userId: identity.userId,
        /* `role` is NOT NULL and a leave never sets one on an existing row, so
           an orphan needs a value. The resolver's "student" default is the safe
           guess, and step 1 of `recordJoin` corrects it from a checked identity
           the moment the join turns up. */
        role: identity.role,
        displayName: identity.displayName,
        joinedAt: null,
        leftAt: event.at,
      });
    });
  } catch (error) {
    console.error(`[attendance] leave failed for session ${event.lessonSessionId}:`, error);
  }
}
