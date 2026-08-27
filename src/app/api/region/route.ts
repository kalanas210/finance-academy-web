import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getRegion } from "@/lib/region-server";
import { REGION_COOKIE, REGION_COOKIE_MAX_AGE } from "@/lib/regions";

/**
 * Resolves a first-time visitor's region and remembers it.
 *
 * Without this, geo detection only ever reached the server. `/` is dynamic so
 * it rendered the right variant from the country header, but the header
 * switcher and every prerendered page read the cookie, found nothing, and
 * showed the global variant. A visitor arriving from a New Zealand address
 * was quoted NZ$140 on the home page and US$85 on /courses for the same
 * package, which is the worst possible way to be wrong about money.
 *
 * The provider calls this once, and only when no cookie exists yet. The route
 * is the only place that can both read the header and write the cookie: a
 * Server Component may read but not write, and doing it in the proxy would
 * put a Set-Cookie on the prerendered marketing pages, which is exactly what
 * stops a CDN caching them.
 */

export async function GET() {
  const region = await getRegion();

  const store = await cookies();
  store.set(REGION_COOKIE, region, {
    path: "/",
    maxAge: REGION_COOKIE_MAX_AGE,
    sameSite: "lax",
    /* Readable by the switcher, so deliberately not httpOnly. It is a display
       preference and carries nothing worth protecting. */
    httpOnly: false,
    secure: process.env.NODE_ENV === "production",
  });

  return NextResponse.json(
    { region },
    /* Per visitor, and only consulted once. Nothing should cache it. */
    { headers: { "Cache-Control": "no-store" } },
  );
}
