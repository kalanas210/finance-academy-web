/**
 * The Next.js instrumentation hook.
 *
 * `register` is called once when a new server instance starts, before it
 * handles any request, and it is the documented place to start work that has to
 * outlive a single request. This app is self-hosted on a VPS as one long-lived
 * Node process, so it is where the two scheduled jobs are wired up:
 * lesson reminders every five minutes, and the recording retention sweep
 * nightly.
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
}
