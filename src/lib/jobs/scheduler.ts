import cron from "node-cron";
import type { ScheduledTask } from "node-cron";

import { expireDueOffers } from "@/lib/chat/offers";
import { dbConfigured } from "@/lib/db";
import { runRecordingRetention } from "@/lib/lessons/recordings";
import { sendDueReminders } from "@/lib/lessons/reminders";

/**
 * The three scheduled jobs, running inside the app process.
 *
 * This deployment is a self-managed OVHcloud VPS behind Cloudflare, not Vercel.
 * There is no platform cron to declare in a `vercel.json`, and `next start` in
 * this version is a single long-lived Node process, so the simplest correct
 * answer is a timer in that process. `src/instrumentation.ts` starts it once,
 * when the server boots.
 *
 * The same work is also reachable over HTTP at `/api/cron/reminders`,
 * `/api/cron/retention` and `/api/cron/offers` behind a bearer token. That is
 * not redundancy for its own sake: the moment the box runs PM2 in cluster mode
 * or more than one container, every process gets its own scheduler and the jobs
 * start racing. The supported answer then is DISABLE_CRON=1 everywhere and one
 * entry in the system crontab hitting the routes. The claim-before-send rule in
 * the reminder job, and the "still sent?" predicate in the offer sweep, mean
 * even a mistake there cannot send the same email twice or expire an offer
 * twice.
 *
 * The chat LISTEN bridge is NOT one of these and has no twin here. It is started
 * from the same `register()` hook and is the exact inverse case: several
 * processes each holding a listener is correct and necessary. See
 * `src/lib/chat/bus.ts`.
 */

/* Next's dev server re-evaluates modules on hot reload, and `register` runs
   again in every forked child. A module-level boolean would reset with the
   module; the global survives, exactly as the database pool handle does. */
const globalForCron = globalThis as unknown as {
  __lemonCronStarted?: boolean;
  __lemonCronTasks?: ScheduledTask[];
};

/**
 * Starts both jobs. Safe to call more than once, returns immediately, and never
 * throws: a scheduler that fails to start must not stop the server booting.
 */
export function startScheduledJobs(): void {
  /* `register` is called in every runtime Next supports. The edge runtime has
     no long-lived process to hold a timer, and importing node-cron there would
     pull Node built-ins into an edge bundle. */
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  if (globalForCron.__lemonCronStarted) return;

  /* The developer opt-out. Without it, `npm run dev` on a machine with a real
     RESEND_API_KEY starts emailing real students every five minutes. */
  if (process.env.DISABLE_CRON === "1") {
    console.info("[cron] DISABLE_CRON=1, so the in-process scheduler is off.");
    return;
  }

  /* Both jobs read the database first and do nothing useful without one. */
  if (!dbConfigured()) {
    console.info("[cron] no DATABASE_URL, so the scheduled jobs are not started.");
    return;
  }

  globalForCron.__lemonCronStarted = true;

  try {
    const tasks: ScheduledTask[] = [
      /* Every five minutes. The reminder windows have a half hour of catch-up,
         so this can miss a few runs without losing anything. */
      cron.schedule("*/5 * * * *", () => void runReminders(), {
        name: "lemon-reminders",
        /* UTC, because these jobs reason about instants. A local zone would
           move the nightly run twice a year for no reason, and every time the
           job actually formats is rendered in a person's own zone anyway. */
        timezone: "UTC",
        /* node-cron's own guard against a slow run being re-entered. A sweep
           that takes longer than five minutes must not overlap itself. */
        noOverlap: true,
      }),
      /* 03:17 UTC. The odd minute is deliberate: nothing else on the box fires
         then, so a slow night of recording deletions is not competing with a
         backup or a certificate renewal. */
      cron.schedule("17 3 * * *", () => void runRetention(), {
        name: "lemon-retention",
        timezone: "UTC",
        noOverlap: true,
      }),
      /* Every ten minutes. An offer that expired eight minutes ago is still
         shown as live, which is a smaller wrong than sweeping every minute for
         a table that changes a handful of times a day. Accepting one in that
         window is refused by `startOfferCheckout`, which reads `expiresAt`
         itself rather than trusting the status, so the gap costs nobody money. */
      cron.schedule("*/10 * * * *", () => void runOffers(), {
        name: "lemon-offers",
        timezone: "UTC",
        noOverlap: true,
      }),
    ];

    globalForCron.__lemonCronTasks = tasks;
    console.info(
      "[cron] reminders every 5 minutes, offer expiry every 10, recording retention at 03:17 UTC.",
    );
  } catch (error) {
    /* Leave the flag set. A schedule that could not be built will not build on
       the next request either, and retrying per request would log the same
       failure forever. */
    console.error("[cron] the scheduled jobs could not be started:", error);
  }
}

/**
 * The job bodies are wrapped rather than passed straight to node-cron.
 *
 * `after()` from next/server is unavailable here: there is no request scope, so
 * the work is done inline. That makes an unhandled rejection in either job an
 * unhandled rejection in the server process, which on some Node configurations
 * takes the whole thing down. Both functions already promise never to throw;
 * this is the second lock on that door.
 */
async function runReminders(): Promise<void> {
  try {
    const result = await sendDueReminders();
    if (result.studentsNotified || result.teachersNotified || result.errors) {
      console.info(
        `[cron] reminders: ${result.studentsNotified} students, ${result.teachersNotified} teachers, ${result.skipped} already claimed, ${result.errors} errors.`,
      );
    }
  } catch (error) {
    console.error("[cron] the reminder job threw:", error);
  }
}

async function runOffers(): Promise<void> {
  try {
    const result = await expireDueOffers();
    /* Silent on a quiet sweep. This runs 144 times a day and most of them find
       nothing; a line each would bury the two that matter. */
    if (result.expired > 0) {
      console.info(`[cron] offers: ${result.expired} expired.`);
    }
  } catch (error) {
    console.error("[cron] the offer expiry job threw:", error);
  }
}

async function runRetention(): Promise<void> {
  try {
    const result = await runRecordingRetention();
    console.info(
      `[cron] retention: ${result.completed} lessons marked finished, ${result.deleted} recordings deleted, ${result.held} held, ${result.failed} failed, ${result.missingAlerts} missing-recording alerts.`,
    );
  } catch (error) {
    console.error("[cron] the retention job threw:", error);
  }
}
