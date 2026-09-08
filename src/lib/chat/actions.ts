"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { asViewer, ensureConversation } from "@/lib/chat/access";
import { sendMessage } from "@/lib/chat/messages";
import {
  fileReport,
  REPORT_REASONS,
  REPORT_TARGET_LABELS,
  type ReportTarget,
} from "@/lib/reports";
import { getCurrentUser } from "@/lib/session";
/* Type-only, and therefore erased at compile time: it adds nothing to the
   action surface this module publishes. */
import type { ActionState } from "@/lib/teacher-actions";

/**
 * The three chat writes a form can reach.
 *
 * Every export of a `"use server"` module is a network endpoint, whether or not
 * the page offering the button was ever rendered, so each of these re-derives
 * who is calling from the session and hands the real decision to a plain module
 * that is not itself an endpoint. Nothing here decides anything about consent,
 * participation or content: `sendMessage`, `ensureConversation` and `fileReport`
 * own those rules, and an action that made its own copy of one would be a second
 * gate to keep in step with the first.
 *
 * The form fields are read defensively for the same reason. A FormData value can
 * be a File, and `form.get()` on a missing field is null, so everything is
 * narrowed to a trimmed string before it is looked at.
 */

/**
 * `ActionState` plus the one state that is neither a success nor an error.
 *
 * A soft-blocked message was accepted, stored and not delivered. Calling that
 * `error` would tell a fourteen year old they did something wrong, and calling
 * it `ok` would tell them their message went through when it did not. It is its
 * own field, rendered as a lemon `Notice tone="warn"`, because this palette has
 * no red by design and a held-back message is the mildest thing in it.
 */
export type ChatActionState = ActionState & {
  /** Set when a message was stored but held back. */
  held?: string;
  /** The labels that matched, for the warning copy. */
  heldMatches?: string[];
  /** Set on success so the composer can clear itself. */
  sentAt?: string;
};

/** A FormData field as a trimmed string, or "". Never a File, never null. */
function field(form: FormData, name: string, max = 500): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * The four things a report can be about, at runtime.
 *
 * Derived from the label record in `src/lib/reports.ts` rather than written out
 * again, so the admin queue and this form can never come to disagree about what
 * a valid target is. Same reasoning for `REPORT_REASONS`, which that module
 * already exports as a runtime array.
 */
const REPORT_TARGETS = Object.keys(REPORT_TARGET_LABELS) as ReportTarget[];

/**
 * Sends one message.
 *
 * Fields: `conversationId`, `body`.
 *
 * Both thread paths are revalidated rather than just the caller's, because one
 * account can hold both roles and, more to the point, this action does not know
 * which portal the form was rendered in. Revalidating a path nobody is looking
 * at costs nothing; missing the one they are looking at leaves them staring at
 * their own message not appearing.
 */
export async function sendMessageAction(
  _prev: ChatActionState,
  form: FormData,
): Promise<ChatActionState> {
  const user = await getCurrentUser();
  if (!user) {
    return { error: "Please sign in again, then send your message." };
  }

  const conversationId = field(form, "conversationId", 64);
  /* The cap here is generous on purpose. `sendMessage` applies the real one, so
     a body trimmed to a different length in two places cannot happen. */
  const body = field(form, "body", 10_000);

  /* `asViewer`, because this action is reached only through the PUBLIC session
     and a public account can no longer be an administrator at all: since S13
     administrators live in `admin_users` with their own Better Auth instance and
     never hold a `user` row. Writing `isAdmin: false` here is therefore a
     statement of fact rather than a default, and `sendMessage`'s own admin
     refusal keeps working for any future caller that is not this one. */
  const result = await sendMessage({ conversationId, user: asViewer(user), body });

  if (!result.ok) return { error: result.refusal.message };

  revalidatePath(`/account/messages/${conversationId}`);
  revalidatePath(`/teacher/messages/${conversationId}`);

  if (result.blocked) {
    return { held: result.notice, heldMatches: result.matches };
  }

  /* A timestamp rather than a boolean, so a composer can clear itself on every
     successful send instead of only on the first one after an error. */
  return { ok: "Sent", sentAt: new Date().toISOString() };
}

/**
 * Opens the conversation with one teacher, then goes to it.
 *
 * Field: `teacherProfileId`.
 *
 * This is what the "Message your teacher" control on an assigned order session
 * posts to. It passes `source: "order"` and nothing else: `ensureConversation`
 * finds the assigned session itself, from the session's own student id,
 * precisely so that a form cannot name which session is supposed to justify
 * the thread. (S12: was `source: "booking"`, re-pointed at the order model
 * since `bookings` is dropped along with the old gig-checkout flow.)
 */
export async function openConversationAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) {
    return { error: "Please sign in again, then open the conversation." };
  }

  const teacherProfileId = field(form, "teacherProfileId", 64);
  if (!teacherProfileId) {
    return { error: "We could not tell which teacher this is for. Please try again from your order." };
  }

  const result = await ensureConversation({ user, teacherProfileId, source: "order" });
  if (!result.ok) return { error: result.refusal.message };

  /* Outside any try/catch. `redirect` works by throwing a control-flow error,
     and catching it turns a navigation into a silent success. */
  redirect(`/account/messages/${result.conversationId}`);
}

/**
 * Files one report.
 *
 * Fields: `targetType`, `messageId?`, `lessonSessionId?`, `teacherProfileId?`,
 * `reason`, `detail?`.
 *
 * Deliberately thin. `fileReport` resolves who is being reported from the target
 * itself rather than from a form field, and re-checks that the reporter could
 * actually see the thing they are reporting; this function only reads the form.
 * A suspended account may still file one, which is why there is no gate here.
 */
export async function fileReportAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) {
    return { error: "Please sign in again, then send your report." };
  }

  const rawTarget = field(form, "targetType", 32);
  const targetType = REPORT_TARGETS.find((value) => value === rawTarget);

  if (!targetType) {
    return { error: "We could not tell what this report is about. Please try again." };
  }

  /* An unrecognised reason becomes "other" rather than a refusal. `fileReport`
     would refuse it, and losing a child's report to a spelling mismatch between
     the form and the queue is a far worse outcome than filing one under a
     slightly vaguer heading. The detail field carries what they actually wrote. */
  const rawReason = field(form, "reason", 64);
  const reason: string = REPORT_REASONS.find((value) => value === rawReason) ?? "other";

  const result = await fileReport({
    user,
    targetType,
    messageId: field(form, "messageId", 64) || null,
    lessonSessionId: field(form, "lessonSessionId", 64) || null,
    teacherProfileId: field(form, "teacherProfileId", 64) || null,
    reason,
    detail: field(form, "detail", 2_000) || null,
  });

  if (!result.ok) return { error: result.refusal.message };

  return {
    ok: "Thank you. Somebody will read this and get back to you. Nothing you have reported is shown to the other person as a report.",
  };
}
