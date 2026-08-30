import { NextResponse } from "next/server";

import type { PayPalCreateOrderResponse } from "@/lib/booking/api-types";
import { toCheckoutProvider } from "@/lib/booking/checkout";
import { holdByReference } from "@/lib/booking/holds";
import { isBookingReference } from "@/lib/booking/reference";
import { createPaypalOrder, paypalAvailableFor } from "@/lib/paypal";
import { getCurrentUser } from "@/lib/session";
import { bookableGig } from "@/lib/teacher-queries";

export const dynamic = "force-dynamic";

/**
 * POST /api/paypal/create
 *
 * Mints a PayPal order for a checkout that has already been started. The
 * `<PayPalButtons>` component's `createOrder` calls this the moment the
 * reader clicks the PayPal button, not any sooner: `startCheckout` only ever
 * puts a `paypal` payload on the intent when Stripe is the chosen provider
 * and PayPal is on offer for the region, and it stops there, deliberately
 * NOT creating an order eagerly. Most students finish with the card form they
 * already see, and minting an order for every one of them would leave PayPal
 * holding an order nobody ever approves.
 *
 * Everything that decides money here comes from the HOLD, never from the
 * request body, which carries nothing but the reference. That is the same
 * rule `startCheckout` itself follows, and it matters just as much here: a
 * PayPal order is a real amount PayPal will show the reader and later let
 * them approve, so a browser that could supply its own figure could quote
 * itself a different lesson's price.
 */

const NO_STORE = { "Cache-Control": "no-store" } as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fail(message: string, status: number) {
  return NextResponse.json({ error: message }, { status, headers: NO_STORE });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return fail("Please sign in to pay with PayPal.", 401);
  }

  const body: unknown = await request.json().catch(() => null);
  const reference =
    isRecord(body) && typeof body.reference === "string" ? body.reference.trim() : "";

  if (!reference || !isBookingReference(reference)) {
    return fail("That checkout could not be found.", 404);
  }

  const hold = await holdByReference(reference);

  /* The student who started this checkout, and nobody else. Every other
     reference-addressed endpoint in this flow (`/simulate`, `/status`) refuses
     the same way, and for the same reason: this is not a read a stranger who
     has guessed a reference should get an answer to, let alone a write. */
  if (!hold || hold.studentId !== user.id) {
    return fail("That checkout could not be found.", 404);
  }

  /*
   * Defence in depth, not the real gate.
   *
   * The button the browser clicked to reach this route only ever renders
   * when the checkout intent carried a `paypal` payload, which `startCheckout`
   * built from these exact two facts. A request straight at this route,
   * skipping the button entirely, must be refused by the same rule rather
   * than merely failing to render one.
   */
  if (!paypalAvailableFor(hold.region) || toCheckoutProvider(hold.provider) !== "stripe") {
    return fail("PayPal is not available for this checkout.", 400);
  }

  if (hold.status !== "pending") {
    /* Already consumed (paid, most likely through the card form beside this
       button) or overtaken by another student after this hold's fifteen
       minutes ran out. Either way there is nothing left here for PayPal to
       pay for, and minting an order for it would only confuse a reader who
       goes on to approve a payment for a slot that no longer exists. */
    return fail("This checkout is no longer open. Please start again.", 409);
  }

  /* A courtesy for the order PayPal shows the reader before they approve it.
     Never required: createPaypalOrder still works with no description. */
  const found = await bookableGig(hold.gigId);

  const result = await createPaypalOrder({
    reference: hold.reference,
    amountMinor: hold.amountMinor,
    currency: hold.currency,
    description: found ? `${found.gig.title} with ${found.teacher.displayName}` : undefined,
  });

  if (!result.ok) {
    console.error(`[paypal] order create failed for ${reference}: ${result.error}`);
    return fail(
      "We could not start PayPal just now. Please try again, or pay by card instead.",
      502,
    );
  }

  const body200: PayPalCreateOrderResponse = { orderId: result.orderId };
  return NextResponse.json(body200, { headers: NO_STORE });
}
