/**
 * Every shape that travels between the database, the SSE route and the browser.
 *
 * Pure and type-only where it can be. No `server-only`, no Drizzle, no
 * `next/*`, so the client hook that reads the EventSource imports the same
 * definitions the route writes, exactly as `src/lib/booking/api-types.ts` does
 * for checkout. A change on either side is then a compile error rather than a
 * field that quietly reads `undefined` in production.
 *
 * ── The one rule that matters ────────────────────────────────────────────────
 *
 * Nothing here carries content. Not a message body, not a name, not an email
 * address. The NOTIFY payload travels through a Postgres channel that any
 * session connected to the database could subscribe to, and the SSE frames go
 * to a browser whose right to see a conversation is decided by the route, not
 * by the event. So an event is a set of ids meaning "something changed here,
 * ask the server for it if you are allowed to". The client re-fetches through
 * the ordinary authorised path and the filter, the block rule and the
 * participant check all get their say on the way back.
 *
 * That also keeps a soft-blocked message's contents out of the channel, which
 * would otherwise be the one place on the platform where the blocked body
 * escaped the block.
 */

/** The Postgres channel. One channel for the whole app; see bus.ts for why. */
export const CHAT_CHANNEL = "lemon_chat";

/**
 * The payload version.
 *
 * A deploy is not atomic: for a few seconds an old process and a new one both
 * hold a LISTEN on the same channel, and the old one will be handed payloads
 * written by the new one. A version field lets the old process drop what it
 * cannot read instead of guessing. Bump it only for a breaking change, and add
 * optional fields rather than bumping wherever that is possible.
 */
export const CHAT_PAYLOAD_VERSION = 1;

/**
 * What NOTIFY carries. Ids only, and well under the 8000 byte payload cap.
 *
 * Short keys because this is a wire format written a few hundred times a day
 * and read by one file at each end, not something a person maintains by hand.
 */
export type ChatNotifyPayload = {
  /** CHAT_PAYLOAD_VERSION. Anything else is ignored by the listener. */
  v: number;
  /** What happened. */
  t: ChatEventType;
  /** conversations.id. Always present: it is what the fan-out filters on. */
  c: string;
  /** messages.id, on a "message" event. */
  m?: string;
  /** offers.id, on an "offer" event. */
  o?: string;
};

/**
 * The four things a live viewer needs to hear about, plus the healing event.
 *
 *  - `message`  a delivered message was inserted. NEVER sent for a blocked one.
 *  - `read`     the other participant's read marker moved, so a badge is stale.
 *  - `offer`    an offer was sent, accepted, declined, withdrawn or expired.
 *  - `removed`  a message that HAD been delivered is now blocked, because an
 *               admin upheld a report against it. It is the only event that
 *               makes a thread shorter, and it needs to exist: without it a
 *               removed message sits on an already-open tab until something
 *               else happens to make the client re-fetch, which on a quiet
 *               thread can be never. A child looking at a message an admin has
 *               just taken down is the case this is for.
 *  - `resync`   the listener lost and regained its connection, so an unknown
 *               number of the above were missed. It carries no conversation id
 *               and every subscriber receives it. LISTEN/NOTIFY has no replay,
 *               so this is the only thing standing between a three second
 *               network blip and a silently dropped message.
 *
 * Adding a member does NOT need CHAT_PAYLOAD_VERSION bumped. An older process
 * mid-deploy reads an unknown `t`, fails its check in `bus.ts` and drops the
 * payload, which is the designed behaviour and shows up as `dropped` on
 * /api/status. Bump the version only when the MEANING of an existing field
 * changes, which is the case an old process cannot detect for itself.
 */
export type ChatEventType = "message" | "read" | "offer" | "removed" | "resync";

/**
 * One event as the in-process bus hands it to a subscriber, and as the SSE
 * route serialises it into a frame.
 *
 * `conversationId` is an empty string on a `resync`, which is the one event
 * that is not about a particular thread. Subscribers test the type first.
 */
export type ChatEvent = {
  type: ChatEventType;
  /** Empty string on `resync`. */
  conversationId: string;
  messageId?: string;
  offerId?: string;
  /** ISO UTC, stamped when the event reached this process. */
  at: string;
};

/* ────────────────────────────────────────────────────────────────────────────
   The SSE wire format

   `event:` is the ChatEventType, `data:` is the JSON below. A browser
   EventSource listens per event name, so a client only wires up the types it
   cares about.
   ──────────────────────────────────────────────────────────────────────────── */

/** The JSON on the `data:` line of every frame. Identical to ChatEvent. */
export type ChatStreamFrame = ChatEvent;

/**
 * How long the browser waits before reconnecting a dropped EventSource.
 *
 * Sent once as a `retry:` line when the stream opens. EventSource reconnects on
 * its own; this only sets the delay.
 */
export const SSE_RETRY_MS = 10_000;

/**
 * The comment frame interval.
 *
 * Cloudflare sits in front of the VPS and closes a proxied response that has
 * been silent too long, so an idle stream has to say something. A comment line
 * (`: ping`) is not an event and never reaches an EventSource handler.
 */
export const SSE_HEARTBEAT_MS = 25_000;

/**
 * How often the client re-fetches when the stream is not working.
 *
 * The fallback, not the mechanism: it runs only after EventSource has errored,
 * and stops again the moment a stream reopens.
 */
export const CHAT_POLL_MS = 10_000;

/**
 * How often an open stream re-resolves which conversations its viewer is in.
 *
 * A conversation created after the stream opened is not in the set the route
 * resolved at open time, so without this a student who receives their very
 * first message sees nothing until they reload. Cheap: one indexed select per
 * viewer per interval.
 */
export const CHAT_SCOPE_REFRESH_MS = 30_000;

/** Builds one SSE frame, terminator included. The route writes exactly this. */
export function chatFrame(event: ChatEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}
