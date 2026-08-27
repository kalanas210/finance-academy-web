import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

/**
 * Proxy, which is what Next 16 calls the file that used to be middleware.
 *
 * This is an optimistic check and nothing more. It looks for the presence of a
 * session cookie so a signed-out visitor bounces straight to /login instead of
 * rendering a page they cannot see. It does NOT validate the session: a forged
 * cookie gets past here and is then rejected by the real check in the server
 * component, via getSession() in src/lib/session.ts.
 *
 * Keeping it to a cookie read is deliberate. Proxy runs on every matched
 * request, and the Next docs are explicit that it is the wrong place for a
 * database round trip or a full authorization decision.
 */

/* Better Auth names its cookie `<prefix>.session_token`, and prefixes that
   with `__Secure-` once cookies are secure, which is anywhere on https. Both
   forms are checked so the same code works in dev and in production. */
const COOKIE = "better-auth.session_token";
const SECURE_COOKIE = `__Secure-${COOKIE}`;

function hasSessionCookie(request: NextRequest) {
  return Boolean(
    request.cookies.get(SECURE_COOKIE)?.value || request.cookies.get(COOKIE)?.value,
  );
}

export function proxy(request: NextRequest) {
  if (hasSessionCookie(request)) return NextResponse.next();

  const { pathname, search } = request.nextUrl;
  const login = new URL("/login", request.url);
  login.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(login);
}

export const config = {
  /* Only the signed-in areas. Everything else, including the whole marketing
     site, skips this entirely. /admin is listed now so the gate exists before
     S3 builds anything behind it. */
  matcher: ["/account/:path*", "/admin/:path*"],
};
