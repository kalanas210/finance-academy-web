import "server-only";

import { sql } from "drizzle-orm";

import { CHAT_CHANNEL, CHAT_PAYLOAD_VERSION, type ChatNotifyPayload } from "@/lib/chat/events";
import type { DbOrTx } from "@/lib/db";

/**
 * The NOTIFY side of the chat bridge.
 *
 * Every write that a live viewer should hear about ends with a call to one of
 * these. They are the only place in the app that issues a NOTIFY.
 *
 * ── Why this takes a database handle, and why you must pass the transaction ──
 *
 * Postgres holds a NOTIFY issued inside a transaction until that transaction
 * COMMITS, and throws it away on a rollback. That is not an inconvenience, it
 * is the entire correctness argument: called with the `tx` handle from the same
 * transaction that inserted the message, a subscriber can never be told about a
 * row that has not committed, and can never be told about one that never
 * existed. Called with the pooled client instead, it runs on a different
 * connection outside the transaction and both of those become possible.
 *
 * So: pass the `tx`. Every helper here takes `DbOrTx` and never reaches for
 * `requireDb()` on its own, precisely so that forgetting is a missing argument
 * rather than a race that shows up once a month.
 *
 * ── Why pg_notify and not NOTIFY ─────────────────────────────────────────────
 *
 * `NOTIFY channel, 'payload'` is a statement and takes literals, which cannot
 * be parameterised and therefore cannot be a prepared statement. The pool runs
 * with `prepare: true`. `pg_notify(text, text)` is an ordinary function call
 * with two parameters, so it prepares cleanly and the payload is bound rather
 * than interpolated. Same shape as the advisory lock in
 * `src/lib/lessons/attendance.ts`.
 *
 * ── Failure ──────────────────────────────────────────────────────────────────
 *
 * These do not catch. A NOTIFY that fails inside a transaction has already
 * poisoned that transaction, so swallowing the error would only produce a
 * confusing failure two statements later. Live delivery is a nicety; the
 * message row is the fact. If the notify path ever becomes flaky, the fix is
 * for the caller to decide, not for this module to hide.
 */

/** The payload cap Postgres enforces on a notification, in bytes. */
const MAX_PAYLOAD_BYTES = 7_900;

async function emit(db: DbOrTx, payload: ChatNotifyPayload): Promise<void> {
  const body = JSON.stringify(payload);

  /* Ids only, so this cannot be hit with the fields above. It is here because
     the day somebody adds a field it must fail loudly at the source rather than
     silently at the far end of a Postgres channel. */
  if (Buffer.byteLength(body, "utf8") > MAX_PAYLOAD_BYTES) {
    throw new Error(`chat notify payload is too large: ${body.slice(0, 120)}`);
  }

  await db.execute(sql`select pg_notify(${CHAT_CHANNEL}, ${body})`);
}

/**
 * A message was delivered.
 *
 * MUST NOT be called for a soft-blocked message. A blocked row is stored and
 * never delivered, and an event here is delivery: it would light up the
 * recipient's thread and move their badge, which is precisely the behaviour the
 * block exists to prevent. The check belongs at the call site, next to the
 * `blocked` flag it is reading, so this function stays a dumb pipe.
 */
export async function notifyMessage(
  db: DbOrTx,
  input: { conversationId: string; messageId: string },
): Promise<void> {
  await emit(db, {
    v: CHAT_PAYLOAD_VERSION,
    t: "message",
    c: input.conversationId,
    m: input.messageId,
  });
}

/**
 * A delivered message has been taken down and is now blocked.
 *
 * The one event that removes something from a thread. It exists because
 * `notifyMessage` is documented never to fire for a blocked message, and quite
 * rightly: that rule is what keeps a soft-blocked message from lighting up a
 * recipient's screen. But a takedown is the opposite situation. The message was
 * already delivered and is already on somebody's screen, and the whole point of
 * upholding a report is that it should stop being there.
 *
 * Reusing `read` for this was the alternative and was rejected: it would put a
 * statement on the channel that is not true, and the next person to debug a
 * badge would have to know that "read" sometimes means "content vanished".
 *
 * Carries the message id for symmetry and for logs. The client does not act on
 * it: as with every other event, it re-fetches the thread through the authorised
 * path and renders whatever the server now says is there, so the block rule and
 * the participant check both still get their say.
 */
export async function notifyRemoved(
  db: DbOrTx,
  input: { conversationId: string; messageId: string },
): Promise<void> {
  await emit(db, {
    v: CHAT_PAYLOAD_VERSION,
    t: "removed",
    c: input.conversationId,
    m: input.messageId,
  });
}

/**
 * A read marker moved, so the other side's unread badge is stale.
 *
 * Sent on both sides deliberately: a student reading on their phone should see
 * the badge clear in the tab they left open on a laptop.
 */
export async function notifyRead(
  db: DbOrTx,
  input: { conversationId: string },
): Promise<void> {
  await emit(db, { v: CHAT_PAYLOAD_VERSION, t: "read", c: input.conversationId });
}

/*
 * There used to be a fifth notifier here, `notifyOffer`, for the five ways a
 * custom offer could change state (sent, accepted, declined, withdrawn,
 * expired). Custom offers are gone entirely (S12 slice 4), and with them every
 * caller of that function, so it is deleted. The "offer" member of
 * `ChatEventType` in `src/lib/chat/events.ts` stays: nothing emits it any more,
 * which is the same inert-but-typed state S11 left `conversations.source`'s
 * "order" value in before anything wrote it, and an old process mid-deploy that
 * still expects it is exactly what that field's version comment is for.
 */
