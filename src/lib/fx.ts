import "server-only";
import type { Currency } from "@/lib/regions";

/**
 * Indicative exchange rates, for the gig editor only.
 *
 * A teacher types four prices, one per currency, and this tells them roughly
 * what the others come to so they are not doing arithmetic in their head.
 * That is the whole job. Nothing here ever computes a price a student pays:
 * every public price is the number the teacher typed for that currency, read
 * straight from its own column.
 *
 * Because it is a hint, it must never be a dependency. If the fetch fails,
 * the editor still renders, with a table baked in below and labelled as old.
 */

export type Rates = Record<Currency, number>;

export type FxHint = {
  /** How many of each currency one US dollar buys. */
  rates: Rates;
  /** When the rates were published, not when we fetched them. */
  asOf: Date;
  /** True when the live fetch failed and the baked-in table is being used. */
  stale: boolean;
};

/**
 * The floor.
 *
 * Observed on 27 August 2026 across four independent sources, which agreed
 * within about a tenth of a percent. Rounded on purpose: six decimals on a
 * table that will be months old invites someone to read it as authoritative.
 */
const FALLBACK: Rates = { USD: 1, LKR: 328.3, NZD: 1.681, AUD: 1.393 };
const FALLBACK_AS_OF = new Date("2026-08-27T00:00:00Z");

/**
 * open.er-api.com, chosen because it is the only keyless endpoint checked
 * that carries all four currencies in one call. The ECB-derived APIs, which
 * are otherwise nicer, have no Sri Lankan rupee at all.
 */
const ENDPOINT = "https://open.er-api.com/v6/latest/USD";

/** Rates move slowly and the source updates once a day. */
const REVALIDATE_SECONDS = 12 * 60 * 60;

type ErApiResponse = {
  result?: string;
  time_last_update_unix?: number;
  rates?: Record<string, number>;
};

export async function fxHint(): Promise<FxHint> {
  try {
    const res = await fetch(ENDPOINT, {
      next: { revalidate: REVALIDATE_SECONDS, tags: ["fx-rates"] },
    });

    /* A 200 is not enough. At least one keyless provider answers auth
       failures with a cheerful 200 and an error body, so the payload has to
       say so itself and carry every currency we asked about. */
    const body = (await res.json()) as ErApiResponse;
    if (!res.ok || body.result !== "success" || !body.rates) throw new Error("bad fx payload");

    const rates: Rates = {
      USD: 1,
      LKR: body.rates.LKR,
      NZD: body.rates.NZD,
      AUD: body.rates.AUD,
    };
    if (!Number.isFinite(rates.LKR) || !Number.isFinite(rates.NZD) || !Number.isFinite(rates.AUD)) {
      throw new Error("fx payload missing a currency");
    }

    return {
      rates,
      asOf: body.time_last_update_unix
        ? new Date(body.time_last_update_unix * 1000)
        : new Date(),
      stale: false,
    };
  } catch {
    /* Not worth a console.error on every render. The UI says it is stale. */
    return { rates: FALLBACK, asOf: FALLBACK_AS_OF, stale: true };
  }
}

/**
 * Converts for display beside an input, and nowhere else.
 *
 * Returns null rather than zero for a blank price, so the caller can show
 * nothing instead of a confident "about US$0".
 */
export function approximate(
  amount: number,
  from: Currency,
  to: Currency,
  rates: Rates,
): number | null {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const usd = amount / rates[from];
  const out = usd * rates[to];
  if (!Number.isFinite(out)) return null;

  /* Rupees to the nearest hundred, the rest to the nearest whole unit. A hint
     accurate to the cent would be pretending to a precision it does not have. */
  return to === "LKR" ? Math.round(out / 100) * 100 : Math.round(out);
}
