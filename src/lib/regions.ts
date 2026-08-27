/**
 * Regions and their currencies.
 *
 * Four regions, four currencies, and no conversion between them anywhere. A
 * gig carries a price the teacher typed for each one, and the site renders the
 * field for the region the visitor is in. There is no base currency and no
 * exchange rate in the pricing path, on purpose: a student always sees the
 * number their teacher chose for them.
 *
 * This module is imported by client components (the switcher, the provider),
 * so it stays free of server-only imports and of anything heavy. The landing
 * page copy lives in region-content.ts and the cookie and header reading in
 * region-server.ts.
 */

export type RegionId = "nz" | "au" | "lk" | "global";

export type Currency = "NZD" | "AUD" | "LKR" | "USD";

export type Region = {
  id: RegionId;
  /** Full name, for the switcher menu and the landing pages. */
  label: string;
  /** What fits in a header button next to a flag. */
  short: string;
  currency: Currency;
  /** Null for "rest of the world", which has no flag to show. */
  flag: string | null;
  /** The OpenGraph locale for this region's landing page. */
  ogLocale: string;
};

export const REGIONS: Record<RegionId, Region> = {
  nz: {
    id: "nz",
    label: "New Zealand",
    short: "NZ",
    currency: "NZD",
    flag: "/images/flags/new-zealand.png",
    ogLocale: "en_NZ",
  },
  au: {
    id: "au",
    label: "Australia",
    short: "AU",
    currency: "AUD",
    flag: "/images/flags/australia.png",
    ogLocale: "en_AU",
  },
  lk: {
    id: "lk",
    label: "Sri Lanka",
    short: "LK",
    currency: "LKR",
    flag: "/images/flags/sri-lanka.png",
    ogLocale: "en_LK",
  },
  global: {
    id: "global",
    label: "Rest of the world",
    short: "Global",
    currency: "USD",
    flag: null,
    ogLocale: "en",
  },
};

/** Menu and landing-page order. Home markets first, then everywhere else. */
export const REGION_IDS = ["nz", "au", "lk", "global"] as const;

export const DEFAULT_REGION: RegionId = "global";

/** Read and written by both the server and the switcher, so it lives here. */
export const REGION_COOKIE = "ll_region";

/** A year. The choice is a preference, not a session. */
export const REGION_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

/**
 * The request header carrying the visitor's country.
 *
 * The app deploys behind Cloudflare, which sets `cf-ipcountry`, but the name
 * is configurable so a different proxy in front does not need a code change.
 * In development there is no proxy and no header, so detection falls through
 * to the default region.
 */
export const GEO_COUNTRY_HEADER = process.env.GEO_COUNTRY_HEADER || "cf-ipcountry";

/** Narrows an untrusted string, from a cookie or a URL, to a real region. */
export function toRegion(value: string | null | undefined): RegionId | null {
  if (!value) return null;
  const id = value.trim().toLowerCase();
  return (REGION_IDS as readonly string[]).includes(id) ? (id as RegionId) : null;
}

/**
 * Maps an ISO 3166-1 alpha-2 country to a region.
 *
 * Only the three home markets have their own region. Everywhere else is
 * `global`, which is the honest answer rather than a guess at the nearest
 * currency.
 */
export function countryToRegion(country: string | null | undefined): RegionId {
  switch (country?.trim().toUpperCase()) {
    case "NZ":
      return "nz";
    case "AU":
      return "au";
    case "LK":
      return "lk";
    default:
      return DEFAULT_REGION;
  }
}

/** The four regions in menu order, for iterating in a component. */
export const REGION_LIST = REGION_IDS.map((id) => REGIONS[id]);
