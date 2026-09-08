import "server-only";

import { eq, sql } from "drizzle-orm";
import { after } from "next/server";

import {
  chatConsentRefusal,
  chatRefusal,
  databaseRefusal,
  participationFor,
  teacherTakenDown,
  TEACHER_TAKEN_DOWN_MESSAGE,
  type ChatAuthor,
  type ChatRefusal,
  type ChatViewer,
} from "@/lib/chat/access";
import { notifyMessage, notifyRead } from "@/lib/chat/notify";
import { notifyNewMessage } from "@/lib/chat/notifications";
import { BLOCKED_MESSAGE_NOTICE, MAX_MESSAGE_LENGTH, screenMessage } from "@/lib/content-filter";
import { getDb } from "@/lib/db";
import { conversations, messages } from "@/lib/db/schema";

/**
 * The chat write path. Two functions, and both of them are gates first.
 *
 * ── The soft block, and its six consequences ─────────────────────────────────
 *
 * `screenMessage` decides whether a message contains contact details or a link
 * to another app. On a hit the row is STORED with `blocked = true` and the
 * matched labels, and then nothing else happens. The point of storing it is that
 * an admin can see what was attempted; the point of doing nothing else is that
 * the recipient must not be able to tell that anything was.
 *
 * Six things must not happen for a blocked message, and each has exactly one
 * enforcement point:
 *
 *   1. the recipient never sees it     -> the visibility filter in
 *                                         `threadForViewer` (queries.ts)
 *   2. it sends no email               -> the `blocked` branch below skips
 *                                         `notifyNewMessage` entirely, so no
 *                                         throttle stamp is spent either
 *   3. it moves no unread badge        -> `blocked = false` in the unread
 *                                         predicate (queries.ts)
 *   4. it does not bump lastMessageAt  -> the column is written only on the
 *                                         unblocked branch below
 *   5. it emits no live event          -> `notifyMessage` is called only on the
 *                                         unblocked branch below
 *   6. it never appears in a preview   -> the preview subquery selects the
 *                                         newest row with `blocked = false`
 *
 * Consequences 2, 4 and 5 all live in this file, inside one `if`. That is on
 * purpose: three separate early returns would be three places for a later edit
 * to add a line on the wrong side of the condition.
 *
 * The sender is told plainly, in `BLOCKED_MESSAGE_NOTICE`. Nobody else learns
 * anything happened, and there is no "your message is under review" state: the
 * message is simply not delivered, and the person who wrote it knows why.
 *
 * ── Why an admin cannot write ────────────────────────────────────────────────
 *
 * `participationFor` gives an admin a role on any conversation, and this module
 * treats that role as "not a participant" for writing. An adult silently
 * appearing inside a child's thread is not a moderation feature. It is exactly
 * the line S5 drew when it refused an admin a lesson room url: oversight is
 * reading and recording, never joining in.
 *
 * Since S13 an administrator is a row in `admin_users` and cannot hold a public
 * session at all, so nothing that reaches this file through a Server Action or a
 * Route Handler can arrive with `isAdmin: true` any more: every public caller
 * hands us `asViewer(user)`. The refusal below stays anyway, because the type is
 * `ChatAuthor` rather than "whatever the public session happens to be" and the
 * only thing stopping a future oversight surface from calling `sendMessage` with
 * an admin viewer is this branch. Deleting it would make that mistake compile.
 */

export type SendMessageResult =
  | { ok: true; messageId: string; blocked: false }
  | { ok: true; messageId: string; blocked: true; matches: string[]; notice: string }
  | { ok: false; refusal: ChatRefusal };

/**
 * Runs work after the response, without letting it hold the response up.
 *
 * `after()` needs a request scope, and every caller of `sendMessage` has one: it
 * is reached from a Server Action or a Route Handler. The catch is there for the
 * day somebody calls this from a script or a job, where the honest fallback is a
 * detached promise: the email may be cut short by a process exit, which is a
 * lost notification, and a lost notification is already the failure mode this
 * whole path is tuned for.
 */
function afterResponse(work: () => Promise<unknown>): void {
  try {
    after(() => work().catch((error: unknown) => console.error("[chat] notification failed:", error)));
  } catch {
    void work().catch((error: unknown) => console.error("[chat] notification failed:", error));
  }
}

/**
 * Sends one message, or explains why it will not.
 *
 * The order below is load bearing. Participation is checked before consent so
 * that a stranger poking at conversation ids learns nothing about their own
 * account state from the difference; consent is checked before the filter so
 * that a restricted student is refused for the reason that is actually true
 * rather than being told their message looked like a phone number.
 */
export async function sendMessage(input: {
  conversationId: string;
  user: ChatAuthor;
  body: string;
}): Promise<SendMessageResult> {
  const db = getDb();
  if (!db) return { ok: false, refusal: databaseRefusal() };

  /* 1. Am I in this conversation at all? A 404 for both "no such thread" and
        "not yours", so a wrong id and a real one somebody else owns are
        indistinguishable from outside. */
  const participation = await participationFor(input.conversationId, input.user);
  if (!participation || participation.role === "admin") {
    return {
      ok: false,
      refusal: chatRefusal(
        "not_a_participant",
        "This conversation is not available.",
        404,
      ),
    };
  }

  /* 2. The takedown gate, for a teacher only.
        `participationFor` awards the teacher role on a profile id matching the
        session and nothing else, and the only takedown this product has leaves
        `user.status` active, so the consent gate below would wave a rejected
        teacher straight through to a child's thread. This Server Action is a
        network endpoint whether or not the portal page that offers the button
        still renders, so the lock has to be here rather than on the page. Same
        line S5 drew for the lesson room and `sendOffer` draws for a plan. */
  if (teacherTakenDown(participation)) {
    return {
      ok: false,
      refusal: chatRefusal("no_relationship", TEACHER_TAKEN_DOWN_MESSAGE, 403),
    };
  }

  /* 3. The consent gate. A 13-15 account without approved parental consent
        cannot send a message, in the same words it cannot book a lesson. */
  const refusal = chatConsentRefusal(input.user);
  if (refusal) return { ok: false, refusal };

  /* 4. The body. Trimmed, non-empty, and capped at the same length the composer
        enforces, because the composer is a courtesy and this is the rule. */
  const body = (input.body ?? "").trim().slice(0, MAX_MESSAGE_LENGTH);
  if (!body) {
    return {
      ok: false,
      refusal: chatRefusal("bad_request", "Write something first, then send it.", 400),
    };
  }

  /* 5. The filter. The browser may have run this already for a live hint; this
        is the copy whose answer counts. */
  const screened = screenMessage(body);

  /* 6. One transaction. The NOTIFY goes inside it and takes the `tx` handle:
        Postgres holds a notification until COMMIT and discards it on rollback,
        so a subscriber can never be told about a row that has not landed. Using
        the pooled handle here would run it on another connection, outside the
        transaction, and both of those become possible. */
  const messageId = await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(messages)
      .values({
        conversationId: input.conversationId,
        senderId: input.user.id,
        body,
        blocked: screened.blocked,
        /* Null rather than [] when nothing matched, so a jsonb scan for rows
           with matches is `is not null` and does not have to know that an empty
           array means the same as no array. */
        filterMatches: screened.blocked ? screened.matches : null,
      })
      .returning({ id: messages.id });

    if (!screened.blocked) {
      /* Consequences 4 and 5, together, inside the one condition that decides
         whether this message exists as far as everyone else is concerned.

         `now()` rather than a JavaScript Date. `messages.created_at` defaults to
         `now()` too, so taking both from the database's clock means the two
         columns describing one message agree exactly, whatever the app server's
         clock thinks. Mixing the two clocks is how a list sorted by
         last_message_at ends up disagreeing with the thread underneath it. */
      await tx
        .update(conversations)
        .set({ lastMessageAt: sql`now()` })
        .where(eq(conversations.id, input.conversationId));

      await notifyMessage(tx, {
        conversationId: input.conversationId,
        messageId: row.id,
      });
    }

    return row.id;
  });

  if (screened.blocked) {
    /* Consequence 2: no email, so no throttle stamp is spent either. A sender
       whose message was held keeps their next real message's notification. */
    return {
      ok: true,
      messageId,
      blocked: true,
      matches: screened.matches,
      notice: BLOCKED_MESSAGE_NOTICE,
    };
  }

  /* 7. The email, after the response. Resend can take a second or two, and the
        person who just pressed send is watching an empty composer: their own
        message appearing on screen must not wait on somebody else's inbox. */
  const recipient = participation.role === "student" ? "teacher" : "student";
  afterResponse(() =>
    notifyNewMessage({ conversationId: input.conversationId, recipient }),
  );

  return { ok: true, messageId, blocked: false };
}

/**
 * Moves this reader's own read marker to now.
 *
 * The marker is per conversation and per side, not per message: three surfaces
 * render one unread number and a per-message flag would need all three to agree
 * about which rows they had counted. `messages.read_at` is deliberately left
 * alone; it is S1's column and nothing in S6 needs a per-message receipt.
 *
 * The read event is notified in the same transaction, so a student reading on
 * their phone watches the badge clear in the tab they left open on a laptop.
 *
 * An admin caller is a silent no-op that reports success. Reading is not
 * participating: an admin opening a conversation must not move a timestamp that
 * a safeguarding review might later read as "the student had seen this".
 */
export async function markConversationRead(input: {
  conversationId: string;
  user: ChatViewer;
}): Promise<{ ok: boolean }> {
  const db = getDb();
  if (!db) return { ok: false };

  const participation = await participationFor(input.conversationId, input.user);
  if (!participation) return { ok: false };
  if (participation.role === "admin") return { ok: true };
  /* A taken-down teacher cannot read the thread, so they must not be able to
     stamp it read either. See `teacherTakenDown` in access.ts. */
  if (teacherTakenDown(participation)) return { ok: false };

  /*
   * The marker is the newest message this reader can actually see, not "now".
   *
   * `now()` looks right and is not. Postgres's `now()` is TRANSACTION start, and
   * `messages.created_at` defaults to `now()` as well, so a message whose
   * transaction began at T0 and committed at T0+4ms carries `created_at = T0`.
   * A read marker stamped at T0+2ms is then already past it, and the unread
   * predicate (`created_at > marker`) would count that message as read forever:
   * no badge, no email, nothing, for a message that had not been written when
   * the reader marked the thread. Moving to `clock_timestamp()` makes it worse,
   * because it moves the marker later still.
   *
   * So the marker is read from the messages themselves. A concurrent
   * uncommitted insert is invisible to this transaction's snapshot, so it cannot
   * be in the max and cannot be covered by the marker; it stays unread, which is
   * the whole point. `now()` remains the answer only for a thread with nothing
   * in it, where the unread count is zero either way.
   */
  const readAt = sql`coalesce((
    select max(${messages.createdAt})
      from ${messages}
     where ${messages.conversationId} = ${input.conversationId}::uuid
       and ${messages.blocked} = false
  ), now())`;

  await db.transaction(async (tx) => {
    await tx
      .update(conversations)
      .set(
        participation.role === "student"
          ? { studentLastReadAt: readAt }
          : { teacherLastReadAt: readAt },
      )
      .where(eq(conversations.id, input.conversationId));

    await notifyRead(tx, { conversationId: input.conversationId });
  });

  return { ok: true };
}
