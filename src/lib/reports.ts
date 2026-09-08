import "server-only";

import { and, desc, eq, inArray, sql, type SQL } from "drizzle-orm";

import { audit } from "@/lib/audit";
import type { ChatRefusal } from "@/lib/chat/access";
import { asViewer, participationFor } from "@/lib/chat/access";
import { notifyRemoved } from "@/lib/chat/notify";
import { getDb, requireDb } from "@/lib/db";
import { conversations, messages, reports, teacherProfiles, user as userTable } from "@/lib/db/schema";
import { sendNotificationEmail, siteUrl } from "@/lib/email";
import { isUuid } from "@/lib/teacher-queries";
import type { AuthUser } from "@/lib/auth";

/**
 * The report state machine, and the two writes that move it.
 *
 * This is the HDCA workflow the locked decisions name: a report is received, the
 * author of the reported thing is told within 48 hours, they get 48 hours to
 * answer, and then somebody decides. Every one of those moments is a stamped
 * column on `reports` and an `audit_log` row, because "when did you tell them,
 * and how long did you give them" is the first question a safeguarding review
 * asks and an inferred answer is not an answer.
 *
 * Two rules run through the whole file, both of them the same rule S3's
 * `decideApplicationAction` follows:
 *
 *  - the transition table is checked on the server, against the state actually
 *    on the row, and a form field naming a report or a next state is treated as
 *    a suggestion from a browser and nothing more;
 *  - the reporter never gets to say who they are reporting. `targetUserId` is
 *    resolved here from the target itself, so a crafted request cannot hang a
 *    report on somebody who had nothing to do with it.
 */

/* ────────────────────────────────────────────────────────────────────────────
   The clocks
   ──────────────────────────────────────────────────────────────────────────── */

/** How long we have to tell the author that something of theirs was reported. */
export const REPORT_NOTIFY_WITHIN_HOURS = 48;

/** How long they then have to answer before an admin decides without them. */
export const REPORT_RESPONSE_WINDOW_HOURS = 48;

const HOUR_MS = 60 * 60 * 1000;

/* ────────────────────────────────────────────────────────────────────────────
   States and transitions
   ──────────────────────────────────────────────────────────────────────────── */

export type ReportTarget = "message" | "lesson" | "profile" | "gig";

export type ReportState =
  | "received"
  | "author_notified"
  | "awaiting_response"
  | "takedown"
  | "kept"
  | "dismissed";

/** What each state means to the admin reading the queue. */
export const REPORT_STATE_LABELS: Record<ReportState, string> = {
  received: "Received",
  author_notified: "Author told",
  awaiting_response: "They have replied",
  takedown: "Taken down",
  kept: "Kept",
  dismissed: "Dismissed",
};

/** The longer sentence, for the decision form and the detail page. */
export const REPORT_STATE_COPY: Record<ReportState, string> = {
  received:
    "Filed and queued. Nobody has been told yet, and the clock on telling the author is running.",
  author_notified:
    "The author has been told and has 48 hours to answer. The response window is running.",
  awaiting_response:
    "The author has answered and you have recorded it. The decision is now yours.",
  takedown: "The content was taken down. This report is closed.",
  kept: "The content was considered and left in place. This report is closed.",
  dismissed: "The report itself was not actionable. This report is closed.",
};

/**
 * Where each state may go next.
 *
 * A terminal state is terminal, and there is deliberately no way back out of
 * one. An admin who changes their mind files a note or a fresh report; a
 * safeguarding record that can be walked backwards is not a record, because the
 * question it exists to answer is "what did you decide, and when", and a row
 * that can be re-decided answers that differently depending on when you ask.
 *
 * `received` can go straight to a decision without the author being told. That
 * is on purpose: a report that turns out to be spam, or a duplicate of one
 * already being handled, should not send a child an email saying somebody
 * complained about them.
 */
export const REPORT_TRANSITIONS = {
  received: ["author_notified", "takedown", "kept", "dismissed"],
  author_notified: ["awaiting_response", "takedown", "kept", "dismissed"],
  awaiting_response: ["takedown", "kept", "dismissed"],
  takedown: [],
  kept: [],
  dismissed: [],
} as const satisfies Record<ReportState, readonly ReportState[]>;

export function canTransition(from: ReportState, to: ReportState): boolean {
  return (REPORT_TRANSITIONS[from] as readonly ReportState[]).includes(to);
}

/** True once a state can no longer move. Used to grey out the decision form. */
export function isTerminalState(state: ReportState): boolean {
  return REPORT_TRANSITIONS[state].length === 0;
}

/**
 * The 48 hour response window has run out and nobody has decided.
 *
 * Only meaningful once `responseDueAt` has been stamped, which happens when the
 * author is told. Before that the deadline that is running is the notify one,
 * which `isNotifyOverdue` below answers, because they are two different
 * promises with two different clocks and one boolean covering both would tell
 * an admin the wrong thing to do next.
 */
export function isReportOverdue(
  row: { state: ReportState; responseDueAt: Date | null },
  now: Date,
): boolean {
  if (isTerminalState(row.state)) return false;
  if (!row.responseDueAt) return false;
  return row.responseDueAt.getTime() <= now.getTime();
}

/** When the author should have been told by. */
export function notifyDeadline(receivedAt: Date): Date {
  return new Date(receivedAt.getTime() + REPORT_NOTIFY_WITHIN_HOURS * HOUR_MS);
}

/** Still sitting in `received` with the 48 hour notify promise already spent. */
export function isNotifyOverdue(
  row: { state: ReportState; receivedAt: Date },
  now: Date,
): boolean {
  if (row.state !== "received") return false;
  return notifyDeadline(row.receivedAt).getTime() <= now.getTime();
}

/* ────────────────────────────────────────────────────────────────────────────
   Reasons

   The same six values the report control offers. They are validated here so a
   hand-posted form cannot write free text into a column the admin queue groups
   and filters on.
   ──────────────────────────────────────────────────────────────────────────── */

export const REPORT_REASONS = [
  "inappropriate",
  "contact_details",
  "harassment",
  "spam",
  "safety",
  "other",
] as const;

export type ReportReason = (typeof REPORT_REASONS)[number];

export const REPORT_REASON_LABELS: Record<ReportReason, string> = {
  inappropriate: "Inappropriate content",
  contact_details: "Asking to move off the platform",
  harassment: "Harassment or bullying",
  spam: "Spam or advertising",
  safety: "A child safety concern",
  other: "Something else",
};

/** A stored reason, rendered for a reader. Unknown values print as themselves. */
export function reportReasonLabel(reason: string): string {
  return REPORT_REASON_LABELS[reason as ReportReason] ?? reason;
}

export const REPORT_TARGET_LABELS: Record<ReportTarget, string> = {
  message: "Message",
  lesson: "Lesson",
  profile: "Teacher profile",
  gig: "Lesson listing",
};

/* ────────────────────────────────────────────────────────────────────────────
   Filing a report
   ──────────────────────────────────────────────────────────────────────────── */

const MAX_DETAIL_LENGTH = 2_000;

/** The states a report is still being worked, for the duplicate guard below. */
const LIVE_STATES: ReportState[] = ["received", "author_notified", "awaiting_response"];

function refuse(
  error: ChatRefusal["error"],
  message: string,
  httpStatus: number,
): { ok: false; refusal: ChatRefusal } {
  return { ok: false, refusal: { error, message, httpStatus } };
}

export type FileReportResult =
  | { ok: true; reportId: string }
  | { ok: false; refusal: ChatRefusal };

/**
 * Files a report, having first checked the reporter could see the thing.
 *
 * Three things this does that a naive version would not:
 *
 *  - **It re-checks visibility.** A message id is a uuid in a form field, and a
 *    report queue that will fetch and display the body of any message id it is
 *    handed is a way to read other people's conversations by guessing. So a
 *    message report goes through `participationFor`, the same helper that
 *    decides whether the reporter could have read it in the first place.
 *  - **It resolves `targetUserId` itself.** Who is being reported is a fact
 *    about the target row, not a claim in the request.
 *  - **It lets a suspended account report.** Every other write in S6 runs the
 *    consent gate; this one deliberately does not. Somebody whose account we
 *    have closed may still be the person best placed to tell us that something
 *    unsafe happened to them, and a closed door there is a closed door on
 *    exactly the report that matters most.
 */
export async function fileReport(input: {
  user: Pick<AuthUser, "id" | "status">;
  targetType: ReportTarget;
  messageId?: string | null;
  lessonSessionId?: string | null;
  teacherProfileId?: string | null;
  reason: string;
  detail?: string | null;
}): Promise<FileReportResult> {
  const db = getDb();
  if (!db) {
    return refuse(
      "database_unavailable",
      "We cannot record a report just now. Please try again in a few minutes.",
      503,
    );
  }

  const reason = input.reason.trim();
  if (!(REPORT_REASONS as readonly string[]).includes(reason)) {
    return refuse("bad_request", "Please choose a reason for this report.", 400);
  }

  const detail = (input.detail ?? "").trim().slice(0, MAX_DETAIL_LENGTH) || null;

  /* Who is being reported, worked out from the target row. Each branch also
     answers "could the reporter see this", because the two questions have the
     same shape and separating them would leave a gap between them. */
  let targetUserId: string | null = null;
  let messageId: string | null = null;
  /* Never reassigned: the "lesson" branch below always refuses before it
     would set this, since Whereby's removal leaves no way to construct a
     lesson report any more. Kept as a variable, not inlined as `null` at its
     one use below, so the insert's shape stays legible next to
     `messageId`/`teacherProfileId`. */
  const lessonSessionId: string | null = null;
  let teacherProfileId: string | null = null;

  if (input.targetType === "message") {
    const id = input.messageId ?? "";
    if (!isUuid(id)) return refuse("bad_request", "That message could not be found.", 400);

    const [row] = await db
      .select({
        id: messages.id,
        senderId: messages.senderId,
        conversationId: messages.conversationId,
      })
      .from(messages)
      .where(eq(messages.id, id))
      .limit(1);

    if (!row) return refuse("not_a_participant", "That message could not be found.", 404);

    /* Not an admin, on purpose, and since S13 that is a fact rather than a
       choice: `input.user` is a public account, administrators live in
       `admin_users`, and `asViewer` is the one helper that says so - it exists
       precisely so a public-site caller cannot accidentally hand the chat code
       an observer. The reasoning it encodes has not changed and still governs
       any admin-side reporting path somebody adds later. Reporting is a
       participant's act: an admin reading a thread on the oversight screen is
       already holding the tools this report would summon, and letting an
       observation there enter the reporter column would blur "somebody
       complained" into "we looked". A person who administers the platform AND
       genuinely holds the student or teacher seat in this thread still passes,
       on their own public account, because participation is tested on the id. */
    const seat = await participationFor(row.conversationId, asViewer({ id: input.user.id }));
    if (!seat) return refuse("not_a_participant", "That message could not be found.", 404);

    messageId = row.id;
    targetUserId = row.senderId;
  } else if (input.targetType === "lesson") {
    /* Whereby is gone (S12) and its only mount point, `/lessons/[id]`, is
       deleted along with it - nothing in the codebase can construct a
       "lesson" report any more. `lessonSessionId` is left null and
       `targetUserId` unresolved, which the checks below refuse the same way
       a made-up id always would have. `ReportTarget` still names "lesson"
       (a historical report can still hold that value) and `reports.
       lesson_session_id` still exists as a plain, non-referencing column
       (S12 drops its FK along with `lesson_sessions` itself, keeping the
       column for historical value) - see `chat/admin-queries.ts`'s
       `reportDetail`, which now always answers `lesson: null` for one. */
    return refuse("not_a_participant", "That lesson could not be found.", 404);
  } else {
    /* A profile or a gig listing. Both are public pages, so there is no
       visibility check to run: anybody who can read the page can report it. */
    const id = input.teacherProfileId ?? "";
    if (!isUuid(id)) return refuse("bad_request", "That teacher could not be found.", 400);

    const [owner] = await db
      .select({ id: teacherProfiles.id, userId: teacherProfiles.userId })
      .from(teacherProfiles)
      .where(eq(teacherProfiles.id, id))
      .limit(1);

    if (!owner) return refuse("not_a_participant", "That teacher could not be found.", 404);

    teacherProfileId = owner.id;
    targetUserId = owner.userId;
  }

  /* A double click, a refreshed tab, or a reporter who is not sure the first
     one worked should not put the same complaint in the queue twice. Scoped to
     this reporter, this target, and reports that are still being worked: a
     genuinely new incident about the same teacher after the last one was closed
     is a new report and gets one. */
  const sameTarget: SQL[] = [];
  if (messageId) sameTarget.push(eq(reports.messageId, messageId));
  if (lessonSessionId) sameTarget.push(eq(reports.lessonSessionId, lessonSessionId));
  if (!messageId && !lessonSessionId && teacherProfileId) {
    sameTarget.push(eq(reports.teacherProfileId, teacherProfileId));
  }

  const [existing] = await db
    .select({ id: reports.id })
    .from(reports)
    .where(
      and(
        eq(reports.reporterId, input.user.id),
        eq(reports.targetType, input.targetType),
        inArray(reports.state, LIVE_STATES),
        ...sameTarget,
      ),
    )
    .orderBy(desc(reports.receivedAt))
    .limit(1);

  if (existing) return { ok: true, reportId: existing.id };

  const [created] = await db
    .insert(reports)
    .values({
      reporterId: input.user.id,
      targetType: input.targetType,
      messageId,
      lessonSessionId,
      teacherProfileId,
      targetUserId,
      reason,
      detail,
    })
    .returning({ id: reports.id });

  /* Default request scope: a person clicked this in a browser, and their ip and
     user agent belong on the row the way they do for every other action a
     signed-in person takes. Only the cron sweeps pass request: "none". */
  await audit({
    /* The reporter, and `kind: "user"` because that is the only table they can
       be in: this is the public-session path and S13 moved administrators to
       `admin_users`. The pair matters here more than almost anywhere else in
       the codebase - "who told us" is the first thing a safeguarding review
       asks, and an id filed under the wrong kind resolves to a stranger or to
       nobody at all. */
    actor: { kind: "user", id: input.user.id },
    action: "report.received",
    entityType: "report",
    entityId: created.id,
    detail: {
      targetType: input.targetType,
      messageId,
      lessonSessionId,
      teacherProfileId,
      targetUserId,
      reason,
    },
  });

  return { ok: true, reportId: created.id };
}

/* ────────────────────────────────────────────────────────────────────────────
   Moving a report along
   ──────────────────────────────────────────────────────────────────────────── */

/** The audit action each transition writes. */
const TRANSITION_ACTIONS: Record<ReportState, string> = {
  received: "report.received",
  author_notified: "report.author_notified",
  awaiting_response: "report.author_responded",
  takedown: "report.takedown",
  kept: "report.kept",
  dismissed: "report.dismissed",
};

const MAX_OUTCOME_LENGTH = 2_000;

export type TransitionReportResult = { ok: true } | { ok: false; message: string };

/**
 * One admin decision, stamped and recorded.
 *
 * The order matters and is the same order S5's reminders use for the same
 * reason: the row is written first and the email is sent afterwards, outside the
 * transaction. An email that fails must not roll back the record of a decision
 * that was genuinely made, and a decision that rolls back must not have already
 * told a child they were reported.
 */
export async function transitionReport(input: {
  /**
   * The deciding administrator, as an id and nothing else.
   *
   * This was `Pick<AuthUser, "id" | "isAdmin">` with an `if (!input.admin.isAdmin)`
   * refusal on the first line. Both are gone, because S13 moved administrators
   * out of the public `user` table into `admin_users`: there is no `isAdmin`
   * field on anything any more, so the guard would not compile, and if it did
   * it would be a tautology - the value now arrives from `requireAdmin()`,
   * which cannot return a non-admin.
   *
   * The gate did not weaken, it moved up and got stricter. It now lives in
   * `requireAdmin()` (`src/lib/admin-session.ts`), called as the first line of
   * `transitionReportAction` in `src/lib/report-actions.ts`, which is the only
   * caller: it resolves a session against `admin_sessions`, a table no public
   * signup can ever put a row in, and redirects to the panel's own sign-in when
   * there is none. What used to be "is this account's flag set" is now "is this
   * a session of the separate administrator instance at all". Keeping a second
   * copy of the check here would be a second chance to get it wrong, which is
   * the argument this file already makes about the transition table.
   *
   * `handled_by` on `reports` is a foreign key to `admin_users`, so an id from
   * anywhere else fails at the database rather than quietly writing a
   * safeguarding decision under a name that resolves to nobody.
   */
  admin: { id: string };
  reportId: string;
  to: ReportState;
  outcome?: string;
}): Promise<TransitionReportResult> {
  const db = requireDb();

  if (!isUuid(input.reportId)) return { ok: false, message: "That report no longer exists." };

  const [row] = await db
    .select()
    .from(reports)
    .where(eq(reports.id, input.reportId))
    .limit(1);

  if (!row) return { ok: false, message: "That report no longer exists." };

  const from = row.state as ReportState;
  const to = input.to;

  if (from === to) {
    return { ok: false, message: `This report is already marked ${REPORT_STATE_LABELS[to].toLowerCase()}.` };
  }

  if (!canTransition(from, to)) {
    return {
      ok: false,
      message: isTerminalState(from)
        ? `This report was closed as ${REPORT_STATE_LABELS[from].toLowerCase()} and cannot be reopened. File a note or a fresh report instead.`
        : `A report that is ${REPORT_STATE_LABELS[from].toLowerCase()} cannot be moved to ${REPORT_STATE_LABELS[to].toLowerCase()}.`,
    };
  }

  /* Telling the author is the one transition that needs somebody to tell. A
     report about a message whose sender has since deleted their account has a
     null target, and stamping "author notified" against nobody would put a
     promise in the record that was never kept. */
  if (to === "author_notified" && !row.targetUserId) {
    return {
      ok: false,
      message:
        "There is nobody left to tell: the account behind this report is no longer on file. Decide it directly instead.",
    };
  }

  const outcome = (input.outcome ?? "").trim().slice(0, MAX_OUTCOME_LENGTH) || null;

  /* A decision with no reasoning is a decision nobody can review later. The
     three closing states ask for one; the two working states do not, because
     "we have told them" needs no explanation. */
  if ((to === "takedown" || to === "kept" || to === "dismissed") && !outcome) {
    return { ok: false, message: "Please write down what you decided and why." };
  }

  const now = new Date();
  const responseDueAt =
    to === "author_notified" ? new Date(now.getTime() + REPORT_RESPONSE_WINDOW_HOURS * HOUR_MS) : null;
  const terminal = to === "takedown" || to === "kept" || to === "dismissed";

  /*
   * Guarded on the state we READ, and the guard is only worth anything because
   * the result is checked.
   *
   * Two admins with the same report open both pass `canTransition`, because both
   * read the same `from`. The `where` clause is what makes the second UPDATE
   * match zero rows. Without inspecting `.returning()` the loser would then fall
   * straight through into the takedown block, the audit write and the author
   * email: a child told "we have removed something after a report" for a report
   * that in fact reads Kept, and an `audit_log` row naming a decision nobody
   * made. For a safeguarding record whose whole purpose is answering "what did
   * you decide and when", that is the worst available failure, so everything
   * with a side effect sits inside this conditional.
   */
  const applied = await db.transaction(async (tx) => {
    const moved = await tx
      .update(reports)
      .set({
        state: to,
        authorNotifiedAt: to === "author_notified" ? now : row.authorNotifiedAt,
        responseDueAt: to === "author_notified" ? responseDueAt : row.responseDueAt,
        respondedAt: to === "awaiting_response" ? now : row.respondedAt,
        resolvedAt: terminal ? now : row.resolvedAt,
        outcome: outcome ?? row.outcome,
        handledBy: terminal ? input.admin.id : row.handledBy,
      })
      .where(and(eq(reports.id, row.id), eq(reports.state, from)))
      .returning({ id: reports.id });

    if (moved.length === 0) return false;

    /* A takedown of a message reuses the soft block wholesale rather than
       inventing a second kind of hidden. `blocked = true` already means "stored
       and never delivered" everywhere in S6: the recipient stops seeing it, it
       counts toward no badge, it never appears in a preview, and admins still
       can. The sender keeps seeing their own message marked as held back, which
       is the honest thing to show somebody whose message was removed. */
    if (to === "takedown" && row.messageId) {
      await tx.update(messages).set({ blocked: true }).where(eq(messages.id, row.messageId));

      const [target] = await tx
        .select({ conversationId: messages.conversationId })
        .from(messages)
        .where(eq(messages.id, row.messageId))
        .limit(1);

      if (target) {
        /* `last_message_at` drives the conversation list's ordering and its
           preview, and both must forget a message that has just been removed.
           Recomputed from the newest surviving delivered message rather than
           decremented, because a takedown can land on any message in the thread
           and only the newest one moved this column in the first place. */
        await tx
          .update(conversations)
          .set({
            lastMessageAt: sql`(
              select max(${messages.createdAt}) from ${messages}
               where ${messages.conversationId} = ${target.conversationId}
                 and ${messages.blocked} = false
            )`,
          })
          .where(eq(conversations.id, target.conversationId));

        /* Tell every open thread, inside the same transaction so that a rolled
           back takedown never claims one happened. `notifyMessage` would be
           wrong here and is documented so: it means "a message was delivered",
           and this is the opposite. `removed` exists for exactly this moment,
           and without it a message an admin has just taken down would sit on a
           tab that is already open until something else happened to make it
           re-fetch. On a quiet thread that is never. */
        await notifyRemoved(tx, {
          conversationId: target.conversationId,
          messageId: row.messageId,
        });
      }
    }

    return true;
  });

  if (!applied) {
    return {
      ok: false,
      message:
        "Somebody else decided this report a moment ago. Open it again to see where it stands.",
    };
  }

  await audit({
    /* `kind: "admin"`, and this one is the whole reason the audit actor grew a
       kind at all. The id came from `requireAdmin()`, so it names a row in
       `admin_users`; filing it as a `user` would send a later reviewer to the
       public table, where it matches nothing, or worse matches an unrelated
       student who happens to share the id space. This row is the record of who
       took a child's message down. */
    actor: { kind: "admin", id: input.admin.id },
    action: TRANSITION_ACTIONS[to],
    entityType: "report",
    entityId: row.id,
    detail: {
      from,
      to,
      targetType: row.targetType,
      messageId: row.messageId,
      lessonSessionId: row.lessonSessionId,
      teacherProfileId: row.teacherProfileId,
      targetUserId: row.targetUserId,
      outcome,
      responseDueAt: responseDueAt?.toISOString() ?? null,
    },
  });

  /* Two of the six transitions tell the author. Both are sent after COMMIT and
     neither is allowed to fail the decision: the record of what was decided is
     the thing that matters, and an unsent email is recoverable by opening the
     report again. */
  if (to === "author_notified" && row.targetUserId) {
    await notifyAuthor(row.targetUserId, "notified", row.targetType as ReportTarget, responseDueAt);
  }
  if (to === "takedown" && row.targetUserId) {
    await notifyAuthor(row.targetUserId, "takedown", row.targetType as ReportTarget, null);
  }

  return { ok: true };
}

/* ────────────────────────────────────────────────────────────────────────────
   Telling the author
   ──────────────────────────────────────────────────────────────────────────── */

const TARGET_NOUNS: Record<ReportTarget, string> = {
  message: "a message you sent",
  lesson: "a lesson you taught",
  profile: "your teacher profile",
  gig: "one of your lesson listings",
};

/**
 * The in-app notice and the email, in that order of importance.
 *
 * The in-app half is not a separate table: `openReportsAgainst(userId)` in
 * `src/lib/chat/queries.ts` reads the same `reports` rows straight back out, so
 * the notice on somebody's account page is the report itself rather than a copy
 * of it that can drift. Marking the report is therefore the notice; this
 * function only has the email left to send.
 *
 * It never names the reporter, never quotes the reported content, and never
 * says what was alleged beyond the fact that something was. All three would
 * turn a report into a message from one person to another, which is precisely
 * what an intermediary is for.
 */
async function notifyAuthor(
  userId: string,
  kind: "notified" | "takedown",
  targetType: ReportTarget,
  responseDueAt: Date | null,
) {
  try {
    const db = getDb();
    if (!db) return;

    const [person] = await db
      .select({ email: userTable.email, name: userTable.name })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .limit(1);

    if (!person?.email) return;

    const noun = TARGET_NOUNS[targetType];
    const account = `${siteUrl()}/account`;

    if (kind === "notified") {
      await sendNotificationEmail({
        to: person.email,
        subject: "Something of yours has been reported",
        heading: "We need to hear from you",
        lines: [
          `Hello ${person.name},`,
          `Somebody has reported ${noun} on Lemon Learning, and we are looking into it.`,
          responseDueAt
            ? `You have ${REPORT_RESPONSE_WINDOW_HOURS} hours to reply, until ${formatUtc(responseDueAt)}. If we do not hear from you by then we will make a decision without your side of it.`
            : `You have ${REPORT_RESPONSE_WINDOW_HOURS} hours to reply. If we do not hear from you by then we will make a decision without your side of it.`,
          "Reply to this email and tell us what happened. Nothing has been removed or changed yet.",
        ],
        action: { href: account, label: "Open your account" },
      });
      return;
    }

    await sendNotificationEmail({
      to: person.email,
      subject: "We have removed something after a report",
      heading: "A decision has been made",
      lines: [
        `Hello ${person.name},`,
        `We have taken down ${noun} following a report. Your account is otherwise unaffected.`,
        "If you think this was the wrong call, reply to this email and tell us why and a person will read it.",
      ],
      action: { href: account, label: "Open your account" },
    });
  } catch (error) {
    /* Loud, and swallowed. The decision is already recorded; a mail server
       outage must not undo it, and an admin can see on the report itself that
       the notice was stamped and re-send it by hand if they need to. */
    console.error("[reports] failed to notify author", userId, kind, error);
  }
}

/** An email is read anywhere, so its one timestamp says which clock it is on. */
function formatUtc(value: Date) {
  return `${new Intl.DateTimeFormat("en-NZ", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(value)} UTC`;
}

/* ────────────────────────────────────────────────────────────────────────────
   One small read, kept here beside the rule it enforces
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Whether a message is currently hidden by a takedown rather than by the filter.
 *
 * Both write `blocked = true`, which is the point: one hidden state, one set of
 * consequences. The distinction only matters to the admin screens, which want
 * to say which of the two happened, so it is derived from the reports table
 * rather than stored twice.
 */
export async function takenDownMessageIds(messageIds: string[]): Promise<Set<string>> {
  const db = getDb();
  if (!db || messageIds.length === 0) return new Set();

  const rows = await db
    .select({ messageId: reports.messageId })
    .from(reports)
    .where(and(eq(reports.state, "takedown"), inArray(reports.messageId, messageIds)));

  return new Set(rows.map((row) => row.messageId).filter((id): id is string => Boolean(id)));
}

/** Reports still being worked, for the dashboard tile and the nav badge. */
export function liveReportStates(): ReportState[] {
  return [...LIVE_STATES];
}
