/**
 * The Next.js instrumentation hook.
 *
 * `register` is called once when a new server instance starts, before it
 * handles any request, and it is the documented place to start work that has to
 * outlive a single request. This app is self-hosted on a VPS as one long-lived
 * Node process, so it is where the chat LISTEN bridge is opened.
 *
 * There used to be an in-process job scheduler wired up here too (lesson
 * reminders, the recording retention sweep, and the custom-offer expiry sweep),
 * started and guarded very differently from the chat bridge below: the
 * scheduler was switched off by DISABLE_CRON because several processes running
 * one job is a race, while the chat bridge has no such flag and must never grow
 * one, since several processes each holding a listener is the whole point of
 * LISTEN/NOTIFY. All three jobs are gone now (S12: Whereby reminders/retention
 * removed in slice 2, custom-offer expiry removed in slice 4 along with offers
 * themselves), so `src/lib/jobs/scheduler.ts` no longer exists and there is
 * nothing left for this file to start beside the chat bridge. See
 * `src/lib/chat/bus.ts`.
 *
 * The file belongs beside `src/app` and `src/proxy.ts`, not inside `app`
 * (node_modules/next/dist/docs/01-app/02-guides/instrumentation.md:43). There is
 * no config flag to set: `experimental.instrumentationHook` does not exist in
 * this version, and instrumentation has been stable since v15.
 *
 * Next skips `register` entirely during `next build`
 * (`NEXT_PHASE === "phase-production-build"`), so a build never starts a timer.
 */
export async function register() {
  /* `register` runs in every runtime. The import lives inside the function, as
     the docs recommend, so this module's Node built-ins are never pulled into
     an edge bundle by a top-level import that runs before this guard. */
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  /* Does not await anything slow. `startChatBridge` kicks the connect off and
     returns, so a database that is not up yet delays nothing here; the first
     SSE subscriber retries it. */
  const { startChatBridge } = await import("@/lib/chat/bus");
  startChatBridge();
}
