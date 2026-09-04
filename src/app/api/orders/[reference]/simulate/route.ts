import { NextResponse } from "next/server";

import { fulfilOrderPayment } from "@/lib/booking/order-fulfil";
import { orderByReference } from "@/lib/order-queries";
import { getCurrentUser } from "@/lib/session";
import { stripeConfigured, stripePublishableKey } from "@/lib/stripe";

export const dynamic = "force-dynamic";

/**
 * POST /api/orders/[reference]/simulate
 *
 * The order analog of `/api/checkout/[reference]/simulate` (`checkout.ts`'s
 * `providerFor` returning `"simulated"`), for the one case that route was
 * never built to cover: an order has no `booking_holds` row to read a frozen
 * `provider` off, because nothing gets held before payment in this flow (S9's
 * whole point). So the same question - "is this student's checkout actually
 * running with no payment keys configured?" - is asked directly here instead
 * of read back from a hold.
 *
 * `startOrderCheckout` only ever hands the browser a `provider: "simulated"`
 * result when it made exactly this check a moment earlier, so this route
 * re-checks it rather than trusting that response: a key added between the
 * intent call and this click must be caught, or a real Stripe configuration
 * could be silently skipped by a stale client screen.
 *
 * No amount is read from the request, same discipline as everywhere else in
 * this file's family: the order row is the only source of what is owed.
 */

const NO_STORE = { "Cache-Control": "no-store" } as const;

type SimulateErrorCode =
  | "not_signed_in"
  | "not_found"
  | "already_settled"
  | "provider_unavailable"
  | "rejected";

function refuse(body: { error: SimulateErrorCode; message: string }, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function POST(
  _request: Request,
  ctx: RouteContext<"/api/orders/[reference]/simulate">,
) {
  const { reference } = await ctx.params;

  const user = await getCurrentUser();
  if (!user) {
    return refuse(
      { error: "not_signed_in", message: "Please sign in to finish this order." },
      401,
    );
  }

  /* Scoped to this student, same as `startOrderCheckout` itself: a reference
     that exists but belongs to somebody else answers exactly like one that
     does not exist at all. */
  const detail = await orderByReference(reference, user.id);
  if (!detail) {
    return refuse({ error: "not_found", message: "That order could not be found." }, 404);
  }

  const { order } = detail;

  if (order.status !== "pending_payment") {
    /* Already paid (a double click racing this same route, or the webhook
       somehow landing first), or moved to a state this route has no business
       touching (cancelled, refunded, a bank-transfer order). Either way,
       nothing to do here; the caller reads the order's own status, not this
       response, to decide what to show. */
    return NextResponse.json({ ok: true, alreadySettled: true }, { headers: NO_STORE });
  }

  /* The refusal that keeps this endpoint honest, mirroring
     `checkout/[reference]/simulate`'s own guard: if Stripe is configured NOW,
     keys were added since `startOrderCheckout` answered "simulated", and
     confirming here would skip a live charge entirely. */
  if (stripeConfigured() && stripePublishableKey()) {
    return refuse(
      {
        error: "provider_unavailable",
        message:
          "Card payments are live now, so this order needs to be paid for properly. Please start again and you will be taken to the payment step.",
      },
      400,
    );
  }

  const paidAt = new Date();
  /* Deterministic so a double click is idempotent: the second call conflicts
     on (provider, provider_payment_id) and comes back already_fulfilled. */
  const providerPaymentId = `SIM-${reference}`;

  const result = await fulfilOrderPayment({
    provider: "simulated",
    providerPaymentId,
    reference,
    amountMinor: order.amountMinor,
    currency: order.currency,
    paidAt,
    rawPayload: {
      source: "orders/simulate",
      reference,
      amountMinor: order.amountMinor,
      currency: order.currency,
      region: order.region,
      confirmedBy: user.id,
      confirmedAt: paidAt.toISOString(),
    },
  });

  if (result.status === "rejected") {
    console.error(`[orders] simulated fulfilment rejected for ${reference}: ${result.reason}`);
    return refuse(
      {
        error: "rejected",
        message:
          "We could not confirm this order. Nothing has been charged. Please contact us and we will sort it out.",
      },
      409,
    );
  }

  return NextResponse.json({ ok: true, alreadySettled: false }, { headers: NO_STORE });
}
