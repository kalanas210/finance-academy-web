import { REGIONS, type Currency, type RegionId } from "@/lib/regions";

/**
 * Money.
 *
 * A gig carries four prices, one per currency, each typed by the teacher.
 * There is no base price and no exchange rate: `formatMoney` picks the field
 * for the active region and renders it. Nothing in this file converts, and
 * nothing downstream should either. The gig editor in S3 shows live FX rates
 * beside the inputs, but those are a hint for the teacher, never a calculation.
 *
 * The keys are snake_case because they are the gig's own column names, which
 * is what the marketplace talks in from S3 onwards.
 */
export type GigPrices = {
  price_lkr: number;
  price_nzd: number;
  price_aud: number;
  price_usd: number;
};

const FIELD: Record<RegionId, keyof GigPrices> = {
  lk: "price_lkr",
  nz: "price_nzd",
  au: "price_aud",
  global: "price_usd",
};

/**
 * Currency symbols, written out rather than taken from Intl.
 *
 * `Intl.NumberFormat` with `style: "currency"` renders NZD and AUD as plain
 * "$" in some ICU versions and "NZ$" in others, which would leave a New
 * Zealand and an Australian price looking identical. Since the whole point is
 * that a student can tell which currency they are being charged in, the
 * disambiguating prefix is ours and does not move.
 */
const PREFIX: Record<Currency, string> = {
  LKR: "LKR ",
  NZD: "NZ$",
  AUD: "A$",
  USD: "US$",
};

/** Grouped digits, with cents only when the amount actually has them. */
function amount(value: number, currency: Currency) {
  /* Rupee prices run to five figures and are never quoted with cents. */
  const decimals = currency === "LKR" || Number.isInteger(value) ? 0 : 2;
  return new Intl.NumberFormat("en-NZ", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatCurrency(value: number, currency: Currency) {
  return `${PREFIX[currency]}${amount(value, currency)}`;
}

/** The price for this region, in this region's currency. Never converted. */
export function priceFor(region: RegionId, prices: GigPrices) {
  return prices[FIELD[region]];
}

/**
 * The rendered price for a region, for example "LKR 25,000" or "NZ$140".
 */
export function formatMoney(region: RegionId, prices: GigPrices) {
  return formatCurrency(priceFor(region, prices), REGIONS[region].currency);
}

export function currencyFor(region: RegionId) {
  return REGIONS[region].currency;
}

/**
 * Adapts a gig row to GigPrices.
 *
 * Drizzle names the properties on a row after the JS field (`priceLkr`) while
 * the database column is `price_lkr`. GigPrices follows the column names,
 * which is the vocabulary the rest of the marketplace uses, so S3 hands its
 * rows through here rather than spelling the mapping out at each call site.
 */
export function gigPrices(row: {
  priceLkr: number;
  priceNzd: number;
  priceAud: number;
  priceUsd: number;
}): GigPrices {
  return {
    price_lkr: row.priceLkr,
    price_nzd: row.priceNzd,
    price_aud: row.priceAud,
    price_usd: row.priceUsd,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   Minor units

   Two representations of money live in this project and they are not
   interchangeable. A gig price is MAJOR units, because a teacher types "45.00"
   into a form. Anything a payment provider settles against is MINOR units,
   integer cents, because that is what Stripe and PayHere reconcile in and
   because an integer cannot drift the way a float can.

   This is the only place the conversion happens. Every amount a student is
   charged is derived here, on the server, from the gig row: an amount that
   arrived from a browser is a suggestion and never a price.
   ──────────────────────────────────────────────────────────────────────────── */

/** The locked platform commission, as a percentage of gross. */
export const COMMISSION_PERCENT = 20;

/**
 * int4 max, which is what every `amount_minor` column is.
 *
 * The price columns are `numeric(12,2)` and hold up to 9,999,999,999.99, about
 * ten thousand times more than the minor-unit columns can take. In rupees a
 * plausible lesson price is five figures, so one extra digit on a rupee price
 * clears this ceiling, and Postgres would refuse the INSERT with an unhelpful
 * message at the worst possible moment: inside a payment webhook, after the
 * student's card has already been charged.
 */
export const MAX_AMOUNT_MINOR = 2_147_483_647;

/**
 * Major units to integer minor units.
 *
 * `Math.round`, never `Math.trunc`, `Math.floor`, `parseInt` or `| 0`. A
 * `numeric(12,2)` read back through Drizzle's `mode: "number"` is an IEEE-754
 * double, and `19.99 * 100` is 1998.9999999999998, so every truncating variant
 * undercharges by a cent on prices that look perfectly ordinary.
 *
 * Throws a RangeError outside [0, MAX_AMOUNT_MINOR] so an impossible price
 * fails at checkout, before anyone pays, rather than in the webhook after they
 * have. The per-currency guardrails default to 0 and may never have been
 * seeded, so this is the only backstop.
 *
 * None of LKR, NZD, AUD or USD is a Stripe zero-decimal currency, so all four
 * multiply by 100. `formatCurrency` rendering rupees without cents above is a
 * display choice and must never be read as "LKR is zero-decimal".
 */
export function toMinor(major: number): number {
  if (!Number.isFinite(major)) {
    throw new RangeError(`Price is not a finite number: ${String(major)}`);
  }
  const minor = Math.round(major * 100);
  if (minor < 0 || minor > MAX_AMOUNT_MINOR) {
    throw new RangeError(
      `Price ${major} is ${minor} minor units, outside the range a payment can carry (0 to ${MAX_AMOUNT_MINOR}).`,
    );
  }
  return minor;
}

/** Minor units back to major, for display and for signing PayHere. */
export function fromMinor(minor: number): number {
  return minor / 100;
}

/** The rendered price from minor units, for example "LKR 25,000" or "NZ$140". */
export function formatMinor(minor: number, currency: Currency) {
  return formatCurrency(fromMinor(minor), currency);
}

/**
 * Gross into commission and teacher net.
 *
 * Net is computed BY SUBTRACTION and never by a second rounding. Rounding both
 * halves independently makes them disagree with the gross for any amount whose
 * 20% lands on a half cent, and nothing in the database enforces that a ledger
 * row's three numbers add up. Subtracting means they always do, and the cent
 * that rounding creates or destroys always lands on the teacher's side rather
 * than being invented out of nowhere.
 */
export function splitCommission(grossMinor: number): {
  grossMinor: number;
  commissionMinor: number;
  netMinor: number;
} {
  const commissionMinor = Math.round((grossMinor * COMMISSION_PERCENT) / 100);
  return { grossMinor, commissionMinor, netMinor: grossMinor - commissionMinor };
}
