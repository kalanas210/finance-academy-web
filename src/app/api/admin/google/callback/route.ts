import { cookies } from "next/headers";

import { getCurrentAdmin } from "@/lib/admin-session";
import { audit } from "@/lib/audit";
import {
  GOOGLE_OAUTH_STATE_COOKIE,
  exchangeCodeForTokens,
  googleCalendarConfigured,
  storeGoogleConnection,
} from "@/lib/calendar/google";

/**
 * Finishes the OAuth flow `src/app/api/admin/google/connect/route.ts` starts:
 * exchanges the authorization code Google redirected back with for tokens,
 * and upserts the one `google_calendar_connections` row.
 *
 * Same admin-session read and 404 discipline as the connect route (see its own
 * comment for why `requireAdmin`'s redirect is the wrong answer here, and why
 * the public session cannot answer this question at all any more).
 *
 * This route's URL is a registered value, not an internal detail. `redirectUri()`
 * in `src/lib/calendar/google.ts` builds the OAuth redirect as
 * `${NEXT_PUBLIC_SITE_URL}/api/admin/google/callback`, and that exact string is
 * typed by hand into the Google Cloud Console: Google compares it
 * character-for-character and refuses any exchange it does not recognise. That
 * is why the S13 route-group split left both Google routes exactly where they
 * were instead of following the pages under `(admin)/` - a route group is
 * URL-transparent, but a real move is not, and the first symptom would be
 * `redirect_uri_mismatch` on every reconnect until somebody re-registered the
 * new address in a console this repository cannot reach. Move or rename this
 * file only in the same change as that console entry.
 */

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const admin = await getCurrentAdmin();
  if (!admin) return notFound();

  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const deniedReason = url.searchParams.get("error");

  const store = await cookies();
  const expectedState = store.get(GOOGLE_OAUTH_STATE_COOKIE)?.value ?? null;
  store.delete(GOOGLE_OAUTH_STATE_COOKIE);

  if (deniedReason) return redirectTo("/admin/settings/google?error=google_denied");
  if (!googleCalendarConfigured()) return redirectTo("/admin/settings/google?error=not_configured");
  if (!code || !state || !expectedState || state !== expectedState) {
    return redirectTo("/admin/settings/google?error=invalid_state");
  }

  const result = await exchangeCodeForTokens(code);
  if (!result.ok) {
    console.error("[admin-google] token exchange failed:", result.error);
    return redirectTo("/admin/settings/google?error=exchange_failed");
  }

  const stored = await storeGoogleConnection({
    accountEmail: result.email,
    accessToken: result.accessToken,
    refreshToken: result.refreshToken,
    expiresIn: result.expiresIn,
    scope: result.scope,
    /* The id from the ADMIN session. S13 repointed
       `google_calendar_connections.connected_by` at `admin_users`, so the
       public id this used to pass would now be rejected by the foreign key -
       and it would be rejected at the very last step, after the consent screen
       and a successful token exchange, which is the most expensive place in
       this flow to fail. */
    connectedBy: admin.id,
  });

  if (!stored) return redirectTo("/admin/settings/google?error=store_failed");

  await audit({
    /* An administrator, and the row has to say which table that id lives in:
       `audit_log.actor_id` has carried ids from both `admin_users` and `user`
       since S13, and `actorKind` is the only thing that makes this one
       resolvable. Filing it as a user would point at whichever student happens
       to share the uuid, or at nobody. */
    actor: { kind: "admin", id: admin.id },
    action: "google_calendar.connected",
    detail: { accountEmail: result.email },
  });

  return redirectTo("/admin/settings/google?connected=1");
}

function redirectTo(location: string): Response {
  return new Response(null, {
    status: 307,
    headers: {
      Location: location,
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
      Vary: "Cookie",
    },
  });
}

function notFound(): Response {
  return new Response(null, {
    status: 404,
    headers: { "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate", Vary: "Cookie" },
  });
}
