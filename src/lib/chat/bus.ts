import "server-only";

import {
  CHAT_CHANNEL,
  CHAT_PAYLOAD_VERSION,
  type ChatEvent,
  type ChatNotifyPayload,
} from "@/lib/chat/events";
import { pgListenClient } from "@/lib/db";

/**
 * The LISTEN side of the chat bridge: one Postgres listener per process, fanned
 * out to every open Server-Sent Events response in that process.
 *
 * ── Why LISTEN/NOTIFY rather than an in-memory emitter ───────────────────────
 *
 * The moment this box runs PM2 in cluster mode or a second container, a message
 * written by worker A has to reach a stream held open by worker B. An in-memory
 * emitter cannot do that; the database already can. Every process opens its own
 * listener, every process hears every NOTIFY, and cross-worker delivery is free.
 *
 * That is the exact inverse of an in-process job scheduler, where several
 * processes running the same job is the bug and DISABLE_CRON is the answer
 * (this app no longer has one: S12 removed the last scheduled job,
 * `src/lib/jobs/scheduler.ts`, along with custom offers). There is
 * deliberately no DISABLE_ flag here and no `/api/cron/` twin: several
 * listeners is the point.
 *
 * ── Why the driver is left to do the hard parts ──────────────────────────────
 *
 * `sql.listen()` in postgres.js builds its own sub-client with `max: 1`,
 * `idle_timeout: null` and `max_lifetime: null`, and installs an `onclose` that
 * re-issues every LISTEN after a drop. So calling it on the pooled handle does
 * NOT take one of the ten pool slots, and the dedicated connection, the backoff
 * and the re-subscribe are all already written and tested. Hand-rolling any of
 * that is how you end up with a `postgres({ max: 1 })` that goes permanently
 * deaf after one network blip, because the generic pool only reconnects when
 * there are queries waiting and a LISTEN connection has none.
 *
 * ── Why the registry lives on globalThis ─────────────────────────────────────
 *
 * The same reason the database pool handle and the cron flag do. Next's dev
 * server re-evaluates modules on hot reload, and the instrumentation bundle and
 * the app bundle can hold separate copies of one module. A module-level Set
 * would then be two Sets: the listener would push into one and the SSE route
 * would read the other, and live delivery would simply never work while looking
 * perfectly correct.
 *
 * ── Why it starts lazily ─────────────────────────────────────────────────────
 *
 * Not from `register()`, which must complete before the server accepts its first
 * request: a slow connect would delay boot, and a deployment with no chat
 * traffic would hold a socket for nothing. The first subscriber starts it. Once
 * started it stays, subscribers or not, because tearing the listener down at
 * zero and rebuilding it on the next arrival is a race with nothing to gain.
 *
 * ── The gap this cannot close on its own ─────────────────────────────────────
 *
 * LISTEN/NOTIFY has no replay. Notifications sent while the listener is
 * disconnected are gone. That is what `onlisten` is for: postgres.js calls it on
 * connect AND on every reconnect, so a reconnect broadcasts a `resync` event and
 * every open stream re-fetches from the database. A three second blip then heals
 * itself instead of silently losing a message.
 */

/** What a subscriber is handed. It must not throw; this module catches anyway. */
export type ChatBusListener = (event: ChatEvent) => void;

type ChatBus = {
  listeners: Set<ChatBusListener>;
  /** In flight while connecting. Null when idle or after a failure. */
  starting: Promise<void> | null;
  /** True once the first `onlisten` has fired. */
  listening: boolean;
  /** Connects plus reconnects. Anything above one means a gap was healed. */
  connects: number;
  /** ISO UTC of the most recent connect, or null. */
  connectedAt: string | null;
  /** Payloads that could not be parsed or carried an unknown version. */
  dropped: number;
};

const globalForBus = globalThis as unknown as { __lemonChatBus?: ChatBus };

function bus(): ChatBus {
  if (!globalForBus.__lemonChatBus) {
    globalForBus.__lemonChatBus = {
      listeners: new Set(),
      starting: null,
      listening: false,
      connects: 0,
      connectedAt: null,
      dropped: 0,
    };
  }
  return globalForBus.__lemonChatBus;
}

/**
 * Hands one event to every subscriber.
 *
 * Iterates a copy, because a subscriber unsubscribing from inside its own
 * handler (which the SSE teardown does, on a closed controller) would otherwise
 * mutate the Set mid-iteration. Each call is guarded on its own: one stream that
 * has died in a way its teardown missed must not stop the other twenty from
 * being fed.
 */
function fanOut(event: ChatEvent): void {
  for (const listener of Array.from(bus().listeners)) {
    try {
      listener(event);
    } catch (error) {
      console.error("[chat] a stream subscriber threw and was skipped:", error);
    }
  }
}

/** Turns one NOTIFY payload into an event, or null if it is not one of ours. */
function parse(raw: string): ChatEvent | null {
  let payload: ChatNotifyPayload;
  try {
    payload = JSON.parse(raw) as ChatNotifyPayload;
  } catch {
    return null;
  }

  /* A rolling deploy has an old process and a new one listening on the same
     channel for a few seconds. Reading a payload this build does not understand
     is the one case where silence beats a guess. */
  if (!payload || payload.v !== CHAT_PAYLOAD_VERSION) return null;
  if (typeof payload.c !== "string" || !payload.c) return null;
  if (
    payload.t !== "message" &&
    payload.t !== "read" &&
    payload.t !== "offer" &&
    payload.t !== "removed"
  ) {
    return null;
  }

  return {
    type: payload.t,
    conversationId: payload.c,
    messageId: typeof payload.m === "string" ? payload.m : undefined,
    offerId: typeof payload.o === "string" ? payload.o : undefined,
    at: new Date().toISOString(),
  };
}

/**
 * Opens the listener, once per process.
 *
 * Never throws: a chat bus that cannot connect must not take down the request
 * that asked for it. The stream still opens, the client still polls every ten
 * seconds, and the conversation still works, more slowly. `starting` is cleared
 * on failure so the next subscriber tries again rather than being wedged behind
 * a rejected promise forever.
 */
function ensureListening(): void {
  const state = bus();
  if (state.starting) return;

  const sql = pgListenClient();
  if (!sql) {
    /* No DATABASE_URL. Everything else in this app degrades the same way, and
       there is nothing to listen to in the first place. */
    return;
  }

  state.starting = sql
    .listen(
      CHAT_CHANNEL,
      (payload) => {
        const event = parse(payload);
        if (!event) {
          state.dropped += 1;
          return;
        }
        fanOut(event);
      },
      () => {
        /* Called on the first connect and on every reconnect. The reconnects
           are the ones that matter: notifications sent while the socket was
           down are gone for good, so every open stream is told to re-read from
           the database. The first connect is skipped because nothing can have
           been missed before there was anything to miss. */
        state.connects += 1;
        state.listening = true;
        state.connectedAt = new Date().toISOString();

        if (state.connects > 1) {
          console.info(`[chat] listener reconnected (${state.connects}), asking every stream to resync.`);
          fanOut({ type: "resync", conversationId: "", at: state.connectedAt });
        }
      },
    )
    .then(() => undefined)
    .catch((error: unknown) => {
      console.error("[chat] the LISTEN connection could not be opened:", error);
      state.starting = null;
      state.listening = false;
    });
}

/**
 * Opens the listener at boot, from `src/instrumentation.ts`.
 *
 * Everything above still holds: `ensureListening` does not await the connect, it
 * only kicks it off and stores the promise, so calling this from `register()`
 * returns immediately and cannot delay the server accepting its first request.
 * What it buys is that the FIRST stream of the process does not have to wait for
 * a TCP connect and a LISTEN round trip before it can be fed, which on a cold
 * box is the difference between a message arriving live and arriving on the ten
 * second poll.
 *
 * The lazy path in `subscribeChat` is kept rather than replaced. If the database
 * is not up yet when the server boots, `ensureListening` clears `starting` on
 * failure and the first subscriber tries again, so an eager start is a pure
 * improvement over a lazy one and never a replacement for it.
 *
 * NOTE the guard that is deliberately ABSENT: there is no DISABLE_CRON here, and
 * no single-worker check of any kind. Several processes each holding a listener
 * is not a race, it is the entire reason LISTEN/NOTIFY was chosen over an
 * in-memory emitter: every worker hears every NOTIFY, so a stream held open by
 * worker B sees a message written by worker A. That is the exact inverse of the
 * scheduler next door, where several processes running one job IS the bug.
 */
export function startChatBridge(): void {
  /* `register` runs in every runtime Next supports. The edge runtime has no
     long-lived process to hold a socket open, and postgres.js is Node-only. */
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  ensureListening();
}

/**
 * Subscribes to every chat event this process hears about.
 *
 * The subscriber receives EVERYTHING: this bus does no filtering at all, on
 * purpose. Deciding who may see a conversation is one question with one answer,
 * and it lives in the SSE route beside the session it is reading. A bus that
 * half-filtered would be a second, weaker copy of that rule, and the weaker copy
 * is the one that eventually gets it wrong.
 *
 * So every caller MUST filter by the viewer's own conversation set before
 * writing anything to a client. `conversationIdsForViewer` in
 * `src/lib/chat/queries.ts` is that filter, and `src/app/api/chat/stream/route.ts`
 * is the one place it is applied.
 *
 * Returns an unsubscribe that is safe to call more than once, because an SSE
 * response gets two independent disconnect signals and both run teardown.
 */
export function subscribeChat(listener: ChatBusListener): () => void {
  const state = bus();
  state.listeners.add(listener);
  ensureListening();

  let done = false;
  return () => {
    if (done) return;
    done = true;
    state.listeners.delete(listener);
  };
}

/**
 * What the bus is doing, for `/api/status` and for a support question that
 * starts "chat is not updating for me".
 *
 * `connects` above one is not a problem, it is the reconnect working.
 * `listening: false` with subscribers above zero is.
 */
export function chatBusStatus(): {
  subscribers: number;
  listening: boolean;
  connects: number;
  connectedAt: string | null;
  dropped: number;
} {
  const state = bus();
  return {
    subscribers: state.listeners.size,
    listening: state.listening,
    connects: state.connects,
    connectedAt: state.connectedAt,
    dropped: state.dropped,
  };
}
