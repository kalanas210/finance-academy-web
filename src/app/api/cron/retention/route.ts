import { cronAuthorized } from "@/lib/cron-auth";
import { runRecordingRetention } from "@/lib/lessons/recordings";

export const dynamic = "force-dynamic";

/**
 * POST /api/cron/retention
 *
 * The nightly recording sweep, reachable over HTTP. Same reasoning as
 * `/api/cron/reminders`: the work normally runs in process from
 * `src/instrumentation.ts`, and this route is how a VPS running several
 * processes drives it from one place instead.
 *
 * The run does three things, and each is independently safe to repeat: it marks
 * lessons whose room has closed as finished, deletes every recording whose
 * thirty days are up and that nobody has put a hold on, and emails an admin
 * once about a finished lesson that has no recording. Running it twice in the
 * same minute changes nothing, because each stage looks at what is still
 * outstanding rather than at what it did last time.
 *
 * 404 rather than 401, and no GET handler. Deleting recordings is not a thing a
 * url visit should do.
 */
export async function POST(request: Request): Promise<Response> {
  if (!cronAuthorized(request)) return new Response("Not found", { status: 404 });

  const result = await runRecordingRetention();
  return Response.json({ ok: true, result });
}
