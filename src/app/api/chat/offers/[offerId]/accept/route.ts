import { NextResponse } from "next/server";

import {
  startOfferCheckout,
  type OfferCheckoutErrorResponse,
} from "@/lib/chat/offer-checkout";
import { getRegion } from "@/lib/region-server";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * POST /api/chat/offers/[offerId]/accept
 *
 * Turns a custom plan into a payment the browser can complete: N slots
 * reserved, one provider intent, one reference the provider will echo back.
 *
 * The body is `{ timezone }` and nothing else. No amount, no currency, no
 * session times, no gig. Every one of those lives on the offer row, which the
 * teacher wrote and the student cannot edit, and this endpoint reads them from
 * there. That is the same rule `/api/checkout/intent` states at length: an
 * amount in a request body is a suggestion from a stranger.
 *
 * The region is resolved HERE, from the student's own request, and nowhere
 * else. A webhook cannot detect a region at all, so it is frozen onto the holds
 * this call creates.
 *
 * `getCurrentUser`, never `requireUser`: `requireUser` redirects, and a 307 to
 * `/login` is not something `fetch` can act on. `src/proxy.ts` matches only
 * `/account` and `/admin`, so this route is its own entire gate.
 */

const NO_STORE = { "Cache-Control": "no-store" } as const;

function refuse(body: OfferCheckoutErrorResponse, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(
  request: Request,
  ctx: { params: Promise<{ offerId: string }> },
): Promise<Response> {
  /* `params` is typed inline rather than taken from the generated RouteContext
     helper: that helper is built from routes the dev server has already
     compiled, and a brand new route has not been compiled the first time
     anybody type-checks it. */
  const { offerId } = await ctx.params;

  const user = await getCurrentUser();
  if (!user) {
    return refuse(
      { error: "not_signed_in", message: "Please sign in to accept this plan." },
      401,
    );
  }

  const body: unknown = await request.json().catch(() => null);
  const timezone =
    body && typeof body === "object" && typeof (body as { timezone?: unknown }).timezone === "string"
      ? (body as { timezone: string }).timezone
      : "";

  const result = await startOfferCheckout({
    user,
    offerId,
    timezone,
    region: await getRegion(),
  });

  if (!result.ok) {
    return refuse({ error: result.error, message: result.message }, result.httpStatus);
  }

  return NextResponse.json(result.intent, { headers: NO_STORE });
}
