import "server-only";
import { cookies, headers } from "next/headers";
import {
  countryToRegion,
  DEFAULT_REGION,
  GEO_COUNTRY_HEADER,
  REGION_COOKIE,
  toRegion,
  type RegionId,
} from "@/lib/regions";

/**
 * Working out which region a visitor is in, server side.
 *
 * Order matters: a choice the visitor made themselves beats a guess from
 * their address, and a guess beats nothing.
 *
 *   1. the ll_region cookie, set by the switcher in the header
 *   2. the country header the front proxy attaches (Cloudflare's cf-ipcountry
 *      by default, overridable with GEO_COUNTRY_HEADER)
 *   3. "global", which is also what every local development request gets,
 *      because there is no proxy in front of a dev server
 *
 * IMPORTANT: calling this reads cookies() and headers(), which opts the route
 * into dynamic rendering. That is intended for `/` and nowhere else. It must
 * NEVER be called from the root layout, which would drag every page in the
 * app, including the four prerendered region landings, into dynamic rendering
 * with it. Client components get the region from RegionProvider instead.
 */
export async function getRegion(): Promise<RegionId> {
  const cookieStore = await cookies();
  const chosen = toRegion(cookieStore.get(REGION_COOKIE)?.value);
  if (chosen) return chosen;

  const requestHeaders = await headers();
  const country = requestHeaders.get(GEO_COUNTRY_HEADER);
  if (country) return countryToRegion(country);

  return DEFAULT_REGION;
}

