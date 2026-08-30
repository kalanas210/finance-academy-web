/**
 * The Next.js instrumentation hook.
 *
 * `register` is called once when a new server instance starts, before it
 * handles any request, and it is the documented place to start work that has to
 * outlive a single request. This app is self-hosted on a VPS as one long-lived
 * Node process, so it is where the scheduled jobs are wired up (lesson reminders
 * every five minutes, the custom-offer expiry sweep every ten, and the recording
 * retention sweep nightly) and where the chat LISTEN bridge is opened.
 *
 * The two are started the same way and guarded very differently, which is worth
 * reading before changing either. The scheduler is switched off by DISABLE_CRON
 * because several processes running one job is a race. The chat bridge has no
 * such flag and must never grow one: several processes each holding a listener
 * is the whole point of LISTEN/NOTIFY, since it is what lets a stream held open
 * by one worker see a message written by another. See `src/lib/chat/bus.ts`.
 *
 * The file belongs beside `src/app` and `src/proxy.ts`, not inside `app`
 * (node_modules/next/dist/docs/01-app/02-guides/instrumentation.md:43). There is
 * no config flag to set: `experimental.instrumentationHook` does not exist in
 * this version, and instrumentation has been stable since v15.
 *
 * Next skips `register` entirely during `next build`
 * (`NEXT_PHASE === "phase-production-build"`), so a build never starts a timer,
 * and it memoises the call per process, so a running server never registers
 * twice. `next dev` runs it in a forked child that restarts on config changes,
 * which is why `startScheduledJobs` also keeps a globalThis-keyed once flag.
 */
export async function register() {
  /* `register` runs in every runtime. The import lives inside the function, as
     the docs recommend, so node-cron and its Node built-ins are never pulled
     into an edge bundle by a top-level import that runs before this guard. */
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { startScheduledJobs } = await import("@/lib/jobs/scheduler");
  startScheduledJobs();

  /* Neither call awaits anything slow. `startChatBridge` kicks the connect off
     and returns, so a database that is not up yet delays nothing here; the first
     SSE subscriber retries it. */
  const { startChatBridge } = await import("@/lib/chat/bus");
  startChatBridge();
}
