"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { requireDb } from "@/lib/db";
import { lessonSessions } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/session";
import { isUuid } from "@/lib/teacher-queries";
import { deleteRecording } from "@/lib/whereby";

/**
 * The two things an admin may do to a lesson recording.
 *
 * Both of them are decisions about a recording of a child, so both re-check
 * `requireAdmin` here rather than trusting the page that rendered the form.
 * That is not belt and braces: every export of a `"use server"` module is a
 * network-callable endpoint, reachable by anyone who can guess an action id,
 * and the only thing standing between that and the delete button is this line.
 *
 * Nothing in the FormData is trusted beyond an id and a fixed keyword. The
 * session is read back from the database, and every branch below decides from
 * the stored row, never from what the browser said about it.
 *
 * Both write an `audit_log` row with the default request handling, so the
 * admin's ip address and browser land on it. That is the opposite of the rule
 * the cron jobs and the Whereby webhook follow, and deliberately so: here there
 * is a person, and "who held this recording back, and from where" is a question
 * a safeguarding review will ask.
 */

export type ActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  ok?: string;
};

/** Trimmed and length capped, the same way `teacher-actions.ts` reads fields. */
function field(form: FormData, name: string, max = 200) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Both actions refresh the same two screens. */
function refresh(sessionId: string) {
  revalidatePath("/admin/sessions");
  revalidatePath(`/admin/sessions/${sessionId}`);
}

/* ────────────────────────────────────────────────────────────────────────────
   Hold
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Exempts one recording from the 30 day retention sweep, or releases it again.
 *
 * The sweep deletes on `delete_after` unless `hold` is true, so this flag is
 * the only thing that keeps a recording alive past a month. It is set while
 * something is being looked into, and released when that finishes; a hold left
 * on forever is a retention policy nobody agreed to.
 *
 * Allowed on a lesson that has no recording yet, on purpose. A complaint often
 * arrives before the recording does, and a reviewer should be able to flag the
 * session the moment they hear about it rather than having to remember to come
 * back once the file lands.
 *
 * form fields: sessionId (uuid), hold ("on" | "off").
 */
export async function setRecordingHoldAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const sessionId = field(form, "sessionId", 40);
  if (!isUuid(sessionId)) return { error: "That is not a lesson we recognise." };

  const raw = field(form, "hold", 8);
  if (raw !== "on" && raw !== "off") return { error: "That is not a change we recognise." };
  const hold = raw === "on";

  const [session] = await db
    .select({
      id: lessonSessions.id,
      hold: lessonSessions.hold,
      recordingId: lessonSessions.recordingId,
      recordingDeletedAt: lessonSessions.recordingDeletedAt,
    })
    .from(lessonSessions)
    .where(eq(lessonSessions.id, sessionId))
    .limit(1);

  if (!session) return { error: "That lesson is no longer here." };

  /* A hold on something already gone protects nothing, and saying so is kinder
     than a success message that quietly means nothing. */
  if (session.recordingDeletedAt && hold) {
    return { error: "This recording has already been deleted, so a hold would not keep anything." };
  }

  if (session.hold === hold) {
    return { ok: hold ? "This recording was already on hold." : "This recording was not on hold." };
  }

  await db
    .update(lessonSessions)
    .set({ hold, updatedAt: new Date() })
    .where(eq(lessonSessions.id, sessionId));

  await audit({
    actorId: admin.id,
    action: "lesson.recording_hold_set",
    entityType: "lesson_session",
    entityId: sessionId,
    detail: { hold, recordingId: session.recordingId },
  });

  refresh(sessionId);

  return {
    ok: hold
      ? "This recording is on hold, so the 30 day sweep will leave it alone."
      : "The hold is released, so this recording follows the usual 30 day retention again.",
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   Delete now
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Deletes one recording at Whereby, ahead of the retention sweep.
 *
 * `recording_deleted_at` is stamped only when Whereby confirms the deletion.
 * Stamping it on a failure would make every later sweep skip a recording that
 * is still sitting in Whereby's store, which is the exact shape of a retention
 * promise that quietly stops being kept.
 *
 * A hold does not block this. The hold exempts a recording from the automatic
 * sweep; an admin pressing a two-step confirm has decided something the sweep
 * cannot know, and refusing them would only mean releasing the hold first and
 * pressing the same button.
 *
 * form fields: sessionId (uuid), confirm ("delete").
 */
export async function deleteRecordingAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const sessionId = field(form, "sessionId", 40);
  if (!isUuid(sessionId)) return { error: "That is not a lesson we recognise." };

  /* The confirm keyword is what separates a deliberate deletion from a stray
     POST at an endpoint somebody found. It is not a substitute for the admin
     check above, and it is not user input we act on: it is a fixed word. */
  if (field(form, "confirm", 16) !== "delete") {
    return { error: "Please confirm the deletion before it goes ahead." };
  }

  const [session] = await db
    .select({
      id: lessonSessions.id,
      recordingId: lessonSessions.recordingId,
      recordingDeletedAt: lessonSessions.recordingDeletedAt,
    })
    .from(lessonSessions)
    .where(eq(lessonSessions.id, sessionId))
    .limit(1);

  if (!session) return { error: "That lesson is no longer here." };
  if (!session.recordingId) return { error: "There is no recording on this lesson to delete." };
  if (session.recordingDeletedAt) return { ok: "This recording has already been deleted." };

  const result = await deleteRecording(session.recordingId);

  if (!result.ok) {
    /* Nothing is written. The row still says the recording exists, because as
       far as anyone can tell it does, and the next sweep will try again. */
    return {
      error: result.retryable
        ? `The recording could not be deleted just now, so nothing has changed. ${result.error}`
        : `The recording could not be deleted, so nothing has changed. ${result.error}`,
    };
  }

  await db
    .update(lessonSessions)
    .set({ recordingDeletedAt: new Date(), recordingStatus: "deleted", updatedAt: new Date() })
    .where(eq(lessonSessions.id, sessionId));

  await audit({
    actorId: admin.id,
    action: "lesson.recording_deleted",
    entityType: "lesson_session",
    entityId: sessionId,
    detail: { recordingId: session.recordingId, reason: "admin_requested" },
  });

  refresh(sessionId);

  return { ok: "The recording has been deleted. This cannot be undone." };
}
