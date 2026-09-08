import { cookies } from "next/headers";

import { getCurrentAdmin } from "@/lib/admin-session";
import {
  GOOGLE_OAUTH_STATE_COOKIE,
  googleAuthorizationUrl,
  googleCalendarConfigured,
  randomOAuthState,
} from "@/lib/calendar/google";

/**
 * Starts the Google OAuth authorization-code flow for the platform's one
 * Calendar connection (BUILD-PLAYBOOK-V2.md section 6.1). The admin settings
 * page's "Connect Google Calendar" button is a plain link to this route.
 *
 * `getCurrentAdmin`, not `requireAdmin`, matching this codebase's other admin
 * API route handlers (the S5-era `src/app/api/admin/recordings/[sessionId]/
 * route.ts` stated the reasoning first; that route is gone as of S12, but the
 * reasoning it established is unchanged): `requireAdmin` redirects, and a
 * redirect to the panel's sign-in page for an unauthorised caller confirms
 * this endpoint exists and behaves; a plain 404 does not. This route also ends
 * in a redirect to an external domain (Google's own consent screen), so it
 * carries the same no-store/no-referrer headers that route already
 * established for the same reason.
 *
 * The session it reads is the ADMIN one. S13 moved administrators out of the
 * public `user` table into `admin_users`, behind their own Better Auth
 * instance and their own cookie, so the `getCurrentUser()` plus `user.isAdmin`
 * pair this route used to run would now answer null for every administrator
 * alive - and because the button on /admin/settings/google is a plain link,
 * the symptom would be a dead link rather than an auth error, which is a much
 * harder thing to diagnose. There is no `admin.isAdmin` to test afterwards and
 * there never will be: holding a session on that instance IS being an
 * administrator, so a second boolean could only ever disagree with the table.
 */

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  const admin = await getCurrentAdmin();
  if (!admin) return notFound();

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
