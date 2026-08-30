import { cronAuthorized } from "@/lib/cron-auth";
import { sendDueReminders } from "@/lib/lessons/reminders";

export const dynamic = "force-dynamic";

/**
 * POST /api/cron/reminders
 *
 * The lesson reminder sweep, reachable over HTTP.
 *
 * Normally this work runs in process on a node-cron timer started from
 * `src/instrumentation.ts`, and this route is never called. It exists for the
 * deployment where that is the wrong answer: PM2 in cluster mode, or more than
 * one container, gives every process its own scheduler and they all sweep at
 * once. The supported arrangement then is DISABLE_CRON=1 everywhere and a
 * single crontab entry on the VPS driving this url.
 *
 * Either way the work is the same and safe to repeat: every reminder is claimed
 * with a conditional stamp before it is sent, so two schedulers racing produce
 * one email and one skip.
 *
 * 404 rather than 401, matching every other ownership refusal in this codebase.
 * An unauthenticated caller learns nothing about whether the endpoint exists.
 *
 * There is no GET. A scheduled job that deletes and emails is not something a
 * browser, a link preview or a crawler should be able to trigger by following a
 * url, and `curl -X POST` is not a hardship for a crontab.
 */
export async function POST(request: Request): Promise<Response> {
  if (!cronAuthorized(request)) return new Response("Not found", { status: 404 });

  const result = await sendDueReminders();
  return Response.json({ ok: true, result });
}
