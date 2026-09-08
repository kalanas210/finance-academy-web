import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import {
  ADMIN_COOKIE_PREFIX,
  PUBLIC_COOKIE_PREFIX,
  sessionCookieNames,
} from "@/lib/auth-cookies";

/**
 * Proxy, which is what Next 16 calls the file that used to be middleware.
 *
 * This is an optimistic check and nothing more. It looks for the presence of a
 * session cookie so a signed-out visitor bounces straight to a sign-in page
 * instead of rendering a page they cannot see. It does NOT validate the
 * session: a forged cookie gets past here and is then rejected by the real
 * check in the server component, via getSession() in src/lib/session.ts or
 * getCurrentAdmin() in src/lib/admin-session.ts.
 *
 * Keeping it to a cookie read is deliberate. Proxy runs on every matched
 * request, and the Next docs are explicit that it is the wrong place for a
 * database round trip or a full authorization decision. It runs on the Node.js
 * runtime (Next 16 gives it no choice; setting `runtime` here throws), so
 * importing better-auth would work - it is still not worth the weight.
 *
 * S13 split the two areas apart. Before it, one cookie check served both
 * prefixes, which meant an ordinary student's cookie satisfied the proxy for
 * /admin and the redirect on failure went to the public /login - a page that
 * now, by design, refuses administrator credentials. Sending a locked-out admin
 * there would be sending them somewhere that cannot help them.
 */

const PUBLIC_COOKIES = sessionCookieNames(PUBLIC_COOKIE_PREFIX);
const ADMIN_COOKIES = sessionCookieNames(ADMIN_COOKIE_PREFIX);

const ADMIN_LOGIN = "/admin/login";

function hasCookie(request: NextRequest, names: readonly string[]) {
  return names.some((name) => Boolean(request.cookies.get(name)?.value));
}

function redirectTo(request: NextRequest, path: string) {
  const { pathname, search } = request.nextUrl;
  const target = new URL(path, request.url);
  target.searchParams.set("next", `${pathname}${search}`);
  return NextResponse.redirect(target);
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (pathname === ADMIN_LOGIN || pathname.startsWith(`${ADMIN_LOGIN}/`)) {
    /* The one page in the panel that a signed-out visitor is meant to reach.
       Bouncing it to itself would be a redirect loop. */
    return NextResponse.next();
  }

  if (pathname === "/admin" || pathname.startsWith("/admin/")) {
    if (hasCookie(request, ADMIN_COOKIES)) return NextResponse.next();
    return redirectTo(request, ADMIN_LOGIN);
  }

  if (hasCookie(request, PUBLIC_COOKIES)) return NextResponse.next();
  return redirectTo(request, "/login");
}

export const config = {
  /* Only the signed-in areas. Everything else, including the whole marketing
     site, skips this entirely. The two prefixes are matched by one proxy rather
     than two files because Next allows only one, and the branch above is what
     keeps them from being treated as the same area. */
  matcher: ["/account/:path*", "/admin/:path*"],
};
