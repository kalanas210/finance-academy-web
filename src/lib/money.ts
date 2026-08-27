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
