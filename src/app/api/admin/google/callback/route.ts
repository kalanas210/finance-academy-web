import { cookies } from "next/headers";

import { audit } from "@/lib/audit";
import {
  GOOGLE_OAUTH_STATE_COOKIE,
  exchangeCodeForTokens,
  googleCalendarConfigured,
  storeGoogleConnection,
} from "@/lib/calendar/google";
import { getCurrentUser } from "@/lib/session";

/**
 * Finishes the OAuth flow `src/app/api/admin/google/connect/route.ts` starts:
 * exchanges the authorization code Google redirected back with for tokens,
 * and upserts the one `google_calendar_connections` row.
 *
 * Same `getCurrentUser` + 404 discipline as the connect route (see its own
 * comment for why `requireAdmin`'s redirect is the wrong answer here).
 */

export const dynamic = "force-dynamic";

export async function GET(request: Request): Promise<Response> {
  const user = await getCurrentUser();
  if (!user || !user.isAdmin) return notFound();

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
    connectedBy: user.id,
  });

  if (!stored) return redirectTo("/admin/settings/google?error=store_failed");

  await audit({
    actorId: user.id,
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
