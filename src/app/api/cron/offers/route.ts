import { expireDueOffers } from "@/lib/chat/offers";
import { cronAuthorized } from "@/lib/cron-auth";

export const dynamic = "force-dynamic";

/**
 * POST /api/cron/offers
 *
 * The custom-offer expiry sweep, reachable over HTTP.
 *
 * Normally this work runs in process on a node-cron timer started from
 * `src/instrumentation.ts`, and this route is never called. It exists for the
 * deployment where that is the wrong answer: PM2 in cluster mode, or more than
 * one container, gives every process its own scheduler and they all sweep at
 * once. The supported arrangement then is DISABLE_CRON=1 everywhere and a single
 * crontab entry on the VPS driving this url, alongside the reminder and
 * retention ones.
 *
 * Either way the work is the same and safe to repeat: every expiry is written
 * with `where status = 'sent'`, so two sweeps racing produce one state change
 * and one no-op rather than two audit rows disagreeing about the same offer.
 *
 * 404 rather than 401, matching every other ownership refusal in this codebase,
 * and matching the two cron routes beside it. An unauthenticated caller learns
 * nothing about whether the endpoint exists, and an unset CRON_SECRET fails
 * closed rather than leaving a public endpoint on every fresh clone.
 *
 * There is no GET. A job that changes state and sends email is not something a
 * browser, a link preview or a crawler should be able to trigger by following a
 * url.
 */
export async function POST(request: Request): Promise<Response> {
  if (!cronAuthorized(request)) return new Response("Not found", { status: 404 });

  const result = await expireDueOffers();
  return Response.json({ ok: true, result });
}
