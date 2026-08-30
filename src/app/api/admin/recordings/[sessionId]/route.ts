import { auditOrThrow } from "@/lib/audit";
import { recordingForPlayback } from "@/lib/lessons/admin-queries";
import { getCurrentUser } from "@/lib/session";
import { getRecordingAccessLink } from "@/lib/whereby";

/**
 * Playing back one lesson recording.
 *
 * This is the ONLY way to watch a recording, and it deliberately owns nothing:
 * the file lives in Whereby's cloud store, we keep no bucket of our own, and
 * the link that opens it is fetched at the moment an admin presses play and
 * then forgotten. Nothing about it is written to the database, to a cache or to
 * a log. A recording of a child in a lesson is the most sensitive thing this
 * system holds, and a long-lived url in a table is a url that outlives the
 * reason it was issued.
 *
 * The audit row is written BEFORE the access link is even asked for, through
 * `auditOrThrow`, and a failure to write it refuses the whole request. A view
 * that was not recorded must not happen, and that is enforced rather than
 * merely arranged: the ordinary `audit()` catches its own failures, so ordering
 * alone would have been a comment rather than a guarantee.
 *
 * Everything that is not an admin with a playable recording answers 404, never
 * 403, matching every other ownership refusal in this codebase: a 403 on a real
 * id and a 404 on an invented one would confirm which lessons exist.
 */

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/admin/recordings/[sessionId]">,
): Promise<Response> {
  const { sessionId } = await ctx.params;

  /* `getCurrentUser`, not `requireAdmin`. requireAdmin redirects, which is the
     right answer for a page and the wrong one here: a redirect to /account
     tells an unauthorised caller that the endpoint exists and behaves. */
  const user = await getCurrentUser();
  if (!user || !user.isAdmin) return notFound();

  const session = await recordingForPlayback(sessionId);
  if (!session) return notFound();

  /* No recording, or one we have already deleted. A deleted recording answers
     404 rather than an explanation, because "there was one and it is gone" is
     already on the lesson's own admin screen, where the reader is signed in. */
  if (!session.recordingId || session.recordingDeletedAt) return notFound();

  /*
   * The log comes first, and `auditOrThrow` rather than `audit`.
   *
   * `audit()` catches its own failures and prints a line, which means the await
   * resolves whether or not a row was written: the ordering alone would be a
   * comment, not a guarantee. A pool exhausted at a busy moment, and an admin
   * watches a recording of a child with nothing anywhere saying they did.
   *
   * It also runs BEFORE the access link is fetched, so a failure here means no
   * link was ever minted at Whereby, rather than one minted and then withheld.
   *
   * The default request handling, on purpose, so the admin's ip address and
   * browser land on the row. This is the one S5 audit call that must NOT pass
   * request: "none": every other S5 writer is a cron job or a webhook with no
   * person behind it, and this one is a person watching a child.
   */
  try {
    await auditOrThrow({
      actorId: user.id,
      action: "lesson.recording_viewed",
      entityType: "lesson_session",
      entityId: sessionId,
      detail: { recordingId: session.recordingId },
    });
  } catch (error) {
    console.error(`[recordings] refusing playback of ${sessionId}, the view could not be logged:`, error);
    return new Response(
      "This recording cannot be opened right now, because the view could not be recorded. Please try again in a moment.",
      { status: 503, headers: { "Content-Type": "text/plain; charset=utf-8", ...NO_STORE } },
    );
  }

  const link = await getRecordingAccessLink(session.recordingId);
  if (!link.ok) {
    /* Reader-safe by construction: `whereby.ts` never puts the api key into an
       error string. A plain sentence first, so an admin who cannot play a
       recording knows whether to try again or to raise it.

       The audit row above stays. It says an admin asked to watch this, which is
       true and worth keeping whether or not Whereby answered. */
    return new Response(
      link.retryable
        ? "The recording could not be opened just now. Please try again in a moment."
        : "The recording could not be opened.",
      { status: 502, headers: { "Content-Type": "text/plain; charset=utf-8", ...NO_STORE } },
    );
  }

  /* Built by hand rather than with Response.redirect, which returns a response
     whose headers are immutable: the no-store header could not be added to it,
     and a cached redirect to a short-lived access link is a link handed to the
     next reader of a shared cache. No-referrer goes with it so the url of the
     admin screen does not travel to Whereby in a Referer header. */
  return new Response(null, {
    status: 307,
    headers: {
      Location: link.data.url,
      "Referrer-Policy": "no-referrer",
      ...NO_STORE,
    },
  });
}

/* ── Small helpers, local to this route ─────────────────────────────────── */

const NO_STORE = {
  "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
  Vary: "Cookie",
} as const;

function notFound() {
  return new Response(null, { status: 404, headers: NO_STORE });
}
