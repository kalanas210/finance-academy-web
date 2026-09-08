import { asViewer } from "@/lib/chat/access";
import { subscribeChat } from "@/lib/chat/bus";
import {
  CHAT_SCOPE_REFRESH_MS,
  SSE_HEARTBEAT_MS,
  SSE_RETRY_MS,
  chatFrame,
  type ChatEvent,
} from "@/lib/chat/events";
import { conversationIdsForViewer, type ChatScope } from "@/lib/chat/queries";
import { getCurrentUser } from "@/lib/session";

/**
 * GET /api/chat/stream
 *
 * One long-lived Server-Sent Events response per open tab, fed by the process's
 * Postgres LISTEN connection. This is the file where a mistake is silent rather
 * than loud, so every part of it is here for a stated reason.
 *
 * ── The rule this route exists to enforce ────────────────────────────────────
 *
 * `subscribeChat` hands EVERY subscriber EVERY event in the process. That is
 * deliberate (see `src/lib/chat/bus.ts`): who may see a conversation is one
 * question with one answer, and the answer lives here, beside the session it is
 * reading, rather than being half-copied into the bus. The consequence is that
 * the membership test below is the only thing standing between a viewer and
 * somebody else's conversation ids. A stream that any signed-in person could
 * read would be a critical defect, not a leak of "just ids": the ids are what a
 * client then asks the server to expand.
 *
 * The scope is re-resolved every thirty seconds because a conversation created
 * after the stream opened is not in the set resolved at open time. Without that,
 * a student receiving their very first message would see nothing until they
 * reloaded, which is precisely the moment live delivery is supposed to matter.
 *
 * ── Why `force-dynamic` is not cosmetic ──────────────────────────────────────
 *
 * Without it this route can be treated as ISR-able, and the ISR branch of Next's
 * route template does `await response.blob()`: it drains the entire body into a
 * buffer before sending a single byte. For a stream that never ends, that is a
 * request that hangs forever with no error anywhere. There is no `runtime`
 * export, because the Edge runtime is deprecated in Next 16 and every route in
 * this repo omits it.
 *
 * ── Why the first chunk is written synchronously ─────────────────────────────
 *
 * Next flushes response headers on the FIRST write, not when the Response is
 * returned. A stream that opens and then waits for a NOTIFY never flushes its
 * headers, so `EventSource.onopen` never fires and the tab sits in CONNECTING
 * looking like a network problem. The `: connected` comment is what starts it.
 *
 * ── Why teardown is wired to two signals ─────────────────────────────────────
 *
 * A single disconnect produces two independent signals: `request.signal` aborts
 * (Next builds it from the node response's `close` event), and the stream's own
 * `cancel()` runs (the pipe is aborted, which cancels the source). Both fire,
 * hence the `done` flag; missing either would leak two intervals and a bus
 * subscription for every abandoned tab, forever.
 */

export const dynamic = "force-dynamic";

const NO_STORE = {
  "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
  Vary: "Cookie",
} as const;

export async function GET(request: Request): Promise<Response> {
  /* `getCurrentUser`, not `requireUser`. requireUser redirects, and a 307 to
     /login is not something an EventSource can act on: the browser would follow
     it, fail to parse an HTML page as a stream, and retry forever. 404 rather
     than 401 for the same reason every other ownership refusal in this codebase
     does: a 403 on a real endpoint and a 404 on an invented one is a difference
     worth reading. `src/proxy.ts` matches only /account and /admin, so nothing
     upstream has checked anything. This is the entire gate. */
  const user = await getCurrentUser();
  if (!user) return new Response(null, { status: 404, headers: NO_STORE });

  /* Resolved BEFORE the stream opens, and never again from a session helper.
     `getSession` reads `headers()` outside its own try/catch on purpose, and
     calling it once the response has been committed is asking for a throw in a
     place nothing can report it. Only these two plain objects cross into the
     closures below.

     `asViewer`, and the viewer rather than the session is what the refresh
     below re-reads, because this is the PUBLIC session and since S13 a public
     account cannot be an administrator: they are rows in `admin_users` behind a
     separate Better Auth instance. `conversationIdsForViewer` therefore can no
     longer answer `{ admin: true }` on this route, so the membership test
     further down is the only branch a stream opened here can take - the
     stricter of the two, and the one this whole file exists to enforce. */
  const viewer = asViewer(user);
  let scope: ChatScope = await conversationIdsForViewer(viewer);

  const encoder = new TextEncoder();
  let teardown: () => void = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let done = false;
      let heartbeat: ReturnType<typeof setInterval> | null = null;
      let refresh: ReturnType<typeof setInterval> | null = null;
      let unsubscribe: (() => void) | null = null;

      /* Defined before anything can call it, so the very first write already has
         a real teardown to fall back on rather than a placeholder. */
      teardown = () => {
        if (done) return;
        done = true;
        if (heartbeat) clearInterval(heartbeat);
        if (refresh) clearInterval(refresh);
        unsubscribe?.();
        try {
          controller.close();
        } catch {
          /* Already closed by the other disconnect signal. Nothing to do. */
        }
      };

      const write = (chunk: string) => {
        if (done) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          /* The client went away in a way neither signal has reported yet.
             Treat it as a disconnect rather than letting the next heartbeat
             throw again in twenty five seconds' time. */
          teardown();
        }
      };

      /* The chunk that flushes the headers, plus the browser's own reconnect
         delay. Both are comments as far as EventSource is concerned, so no
         handler sees them. */
      write(`: connected\n\nretry: ${SSE_RETRY_MS}\n\n`);

      unsubscribe = subscribeChat((event: ChatEvent) => {
        /* A resync carries no conversation id and goes to everybody: the
           listener reconnected, an unknown number of notifications were lost
           while it was down, and every client has to re-read from the database.
           LISTEN/NOTIFY has no replay, so this is the only thing between a three
           second blip and a silently dropped message. */
        if (event.type === "resync") {
          write(chatFrame(event));
          return;
        }

        /* THE membership test. Everything above is plumbing; this line is the
           authorisation. */
        if (!scope.admin && !scope.conversationIds.includes(event.conversationId)) return;

        write(chatFrame(event));
      });

      /* Cloudflare sits in front of the VPS and closes a proxied response that
         has been silent too long, so an idle stream has to say something. */
      heartbeat = setInterval(() => write(": ping\n\n"), SSE_HEARTBEAT_MS);

      refresh = setInterval(() => {
        conversationIdsForViewer(viewer)
          .then((next) => {
            scope = next;
          })
          .catch((error: unknown) => {
            /* Keep the old scope and keep the stream. A failed refresh means a
               brand new conversation stays quiet until the next tick, which the
               client's ten second polling fallback covers anyway. */
            console.error("[chat] could not refresh a stream's conversation scope:", error);
          });
      }, CHAT_SCOPE_REFRESH_MS);

      /* Signal one of two. The other is `cancel()` below. */
      request.signal.addEventListener("abort", teardown);
      if (request.signal.aborted) teardown();
    },

    /* Signal two of two. Idempotent by way of the `done` flag. */
    cancel() {
      teardown();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      ...NO_STORE,
      Connection: "keep-alive",
      /* Nginx and friends buffer a proxied response by default, which turns a
         stream into one very slow download. Set on THIS response only: the Next
         docs show it configured globally, and copying that would put it on every
         response on the marketing site. */
      "X-Accel-Buffering": "no",
    },
  });
}
