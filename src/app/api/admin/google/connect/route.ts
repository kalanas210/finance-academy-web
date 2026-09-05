import { cookies } from "next/headers";

import {
  GOOGLE_OAUTH_STATE_COOKIE,
  googleAuthorizationUrl,
  googleCalendarConfigured,
  randomOAuthState,
} from "@/lib/calendar/google";
import { getCurrentUser } from "@/lib/session";

/**
 * Starts the Google OAuth authorization-code flow for the platform's one
 * Calendar connection (BUILD-PLAYBOOK-V2.md section 6.1). The admin settings
 * page's "Connect Google Calendar" button is a plain link to this route.
 *
 * `getCurrentUser`, not `requireAdmin`, matching this codebase's other admin
 * API route handlers (the S5-era `src/app/api/admin/recordings/[sessionId]/
 * route.ts` stated the reasoning first; that route is gone as of S12, but the
 * reasoning it established is unchanged): `requireAdmin` redirects,
 * and a redirect to `/account` for an unauthorised caller confirms this
 * endpoint exists and behaves; a plain 404 does not. This route also ends in
 * a redirect to an external domain (Google's own consent screen), so it
 * carries the same no-store/no-referrer headers that route already
 * established for the same reason.
 */

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const user = await getCurrentUser();
  if (!user || !user.isAdmin) return notFound();

  if (!googleCalendarConfigured()) {
    return redirectTo("/admin/settings/google?error=not_configured");
  }

  /* A random, single-use value, checked back by the callback route below
     against this same cookie: without it, a crafted request straight to
     /api/admin/google/callback with an attacker's own authorization code
     could connect a Google account nobody here actually consented to. */
  const state = randomOAuthState();
  const store = await cookies();
  store.set(GOOGLE_OAUTH_STATE_COOKIE, state, {
    path: "/",
    maxAge: 10 * 60,
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
  });

  return redirectTo(googleAuthorizationUrl(state));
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
