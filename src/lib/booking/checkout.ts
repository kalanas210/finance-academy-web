import "server-only";

import { availabilityFor } from "@/lib/availability-queries";
import type { CheckoutErrorCode, CheckoutIntentResponse, CheckoutProvider } from "@/lib/booking/api-types";
import { generateTeacherSlots, MAX_HORIZON_DAYS, type Slot } from "@/lib/booking/slots";
import { payhereConfigured } from "@/lib/payhere";
import type { RegionId } from "@/lib/regions";
import { stripeConfigured, stripePublishableKey } from "@/lib/stripe";

/**
 * The one-to-one checkout intent this module used to start
 * (`startCheckout`, from "this student clicked a time" to "here is what the
 * browser needs to pay") is gone as of S9: one-to-one booking no longer
 * chooses a teacher or a time at checkout at all, and lives instead in
 * `src/lib/booking/order-checkout.ts`'s `startOrderCheckout`. What remains
 * here is everything group checkout (`group-checkout.ts`) and custom-offer
 * checkout (`chat/offer-checkout.ts`) still import: `offeredSlot`, `findSlot`,
 * `utcDayKey`, `planFor`, `providerFor`, `simulatedReason`, `splitName`,
 * `toCheckoutProvider`, and the `CheckoutPlan`/`StartCheckoutResult` types.
 * Neither of those flows is retired yet (group classes go in S11, custom
 * offers in S12), so none of this is safe to remove until then.
 */

const MS_PER_DAY = 86_400_000;

/** The UTC calendar date of an instant, which is how the date column is keyed. */
function utcDayKey(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

export type StartCheckoutResult =
  | { ok: true; intent: CheckoutIntentResponse }
  | { ok: false; error: CheckoutErrorCode; message: string; httpStatus: number };

/**
 * Reads the database's payment_provider enum back as a `CheckoutProvider`.
 *
 * Every member now has an explicit case: `paypal` landed in S7 and a
 * `payments` row genuinely carries it once a PayPal capture reaches
 * `fulfilPayment` (`src/app/api/paypal/capture/route.ts` and the webhook both
 * pass `provider: "paypal"`). A `booking_holds` row, by contrast, is never
 * actually written with `provider = 'paypal'` (`providerFor` below never
 * returns it, and PayPal only ever pays a hold `providerFor` already put down
 * as `"stripe"`), so this case is exercised only when reading a `payments`
 * row back, never a hold's own frozen choice. `manual` remains the fallback
 * for anything genuinely unrecognised, which today is nothing: every member
 * of the enum has a case above it.
 */
export function toCheckoutProvider(value: string): CheckoutProvider {
  switch (value) {
    case "stripe":
      return "stripe";
    case "payhere":
      return "payhere";
    case "paypal":
      return "paypal";
    case "simulated":
      return "simulated";
    default:
      return "manual";
  }
}

/**
 * Which provider takes the money.
 *
 * Sri Lanka pays through PayHere in rupees, and falls back to Stripe charging
 * LKR when the merchant credentials are absent, which is the locked decision
 * written out. Everywhere else is Stripe. With no keys at all the flow runs in
 * the labelled simulated mode through the same server-side write path, so a
 * fresh clone can be demonstrated end to end.
 *
 * A zero price never reaches a provider: there is nothing to charge, and both
 * Stripe and PayHere refuse a zero amount anyway.
 *
 * The answer is frozen onto `booking_holds.provider` at intent time and read
 * back at fulfilment. It is never re-derived later, because configuration can
 * change between the two and a payment nobody can attribute to a provider is a
 * payment nobody can reconcile.
 */
export function providerFor(region: RegionId, amountMinor: number): CheckoutProvider {
  if (amountMinor === 0) return "manual";
  if (region === "lk") {
    if (payhereConfigured()) return "payhere";
    return stripeConfigured() ? "stripe" : "simulated";
  }
  return stripeConfigured() ? "stripe" : "simulated";
}

/** Human sentence for why a flow is simulated. Rendered verbatim to the reader. */
export function simulatedReason(region: RegionId): string {
  const keys =
    region === "lk"
      ? "No PayHere or Stripe keys are set for Sri Lanka yet"
      : "No Stripe keys are set yet";
  return `${keys}, so this checkout is running in simulated mode. No card is charged and no money moves. The lesson is booked for real and the receipt is labelled as simulated.`;
}

/**
 * Everything a provider needs that lives in the environment rather than in the
 * database, gathered BEFORE the slot is reserved.
 *
 * A half-configured Stripe (a secret key with no publishable key) can create a
 * PaymentIntent the browser has no way to confirm. Finding that out after the
 * hold exists would block a teacher's slot for fifteen minutes for nothing, so
 * the check runs first and the student sees a plain refusal instead.
 *
 * Exported for S6. Accepting a custom offer reserves several slots against one
 * payment and cannot reuse `startCheckout`, whose money comes from a gig price
 * rather than from a teacher-set total, but it must ask the environment exactly
 * the same questions in exactly the same order. Two copies of this would drift.
 */
export type CheckoutPlan =
  | { ok: true; provider: "stripe"; publishableKey: string }
  | { ok: true; provider: "payhere"; merchantId: string }
  | { ok: true; provider: "simulated" }
  | { ok: true; provider: "manual" }
  | { ok: true; provider: "paypal" }
  | { ok: false; message: string };

export function planFor(provider: CheckoutProvider): CheckoutPlan {
  switch (provider) {
    case "stripe": {
      const publishableKey = stripePublishableKey();
      if (!publishableKey) {
        return {
          ok: false,
          message:
            "Card payments are not finished being set up here. Please try again shortly, or contact us and we will take the booking by hand.",
        };
      }
      return { ok: true, provider, publishableKey };
    }
    case "payhere": {
      const merchantId = process.env.PAYHERE_MERCHANT_ID;
      if (!merchantId) {
        return {
          ok: false,
          message:
            "Rupee payments are not finished being set up here. Please try again shortly, or contact us and we will take the booking by hand.",
        };
      }
      return { ok: true, provider, merchantId };
    }
    /* Unreachable in practice: a hold's own `provider` is never "paypal" (see
       `toCheckoutProvider`'s own comment), so this call is only ever made with
       "paypal" if that changes later. Handled explicitly rather than folded
       into `default` purely so this type-checks for every member of
       `CheckoutProvider` without silently widening `CheckoutPlan`'s `simulated`
       or `manual` branches to cover a case that means something different. */
    case "paypal":
      return { ok: true, provider };
    default:
      return { ok: true, provider };
  }
}

/**
 * The posted start, matched against a grid the engine produced.
 *
 * Compared as instants rather than as strings, because "…T05:00:00.000Z" and
 * "…T05:00Z" are the same moment and a browser may send either. Returning the
 * slot rather than a boolean means the end instant also comes from the engine
 * instead of being recomputed by adding minutes to a Date, which crosses a
 * daylight-saving change wrong.
 */
function findSlot(groups: Iterable<Slot[]>, startISO: string): Slot | null {
  const target = Date.parse(startISO);
  if (Number.isNaN(target)) return null;

  for (const slots of groups) {
    for (const slot of slots) {
      if (Date.parse(slot.start) === target) return slot;
    }
  }
  return null;
}

/**
 * The same start, tested against the teacher's calendar with occupancy left
 * out of the question.
 *
 * Two different questions get asked about a slot and only one of them belongs
 * to the engine. "Does this teacher offer this instant" is a matter of their
 * weekly hours, their blocked days, their notice period and their horizon, and
 * that is what this re-runs. "Is this instant still free" is a matter of who
 * holds it right now, and the only answer worth having is the one `takeHold`
 * gets from a unique index inside a single statement.
 *
 * The distinction is not academic. `slotsForGig` subtracts every live hold,
 * INCLUDING the caller's own, so a student who reloads the payment step and
 * re-submits is shown their own reservation as somebody else's and told to
 * pick another time. Reserving the same slot twice is exactly the case
 * `takeHold` reuses a reference for, and it can never be reached if this
 * function refuses first.
 *
 * Nothing is relaxed by asking the narrower question. A start this returns is
 * still one the teacher genuinely offers; if another student holds it, or a
 * booking already sits on it, `takeHold` refuses and the reader is told the
 * time was taken, which is both true and the same answer they would have got
 * from a grid that was already a few seconds stale by the time they read it.
 *
 * Exported for S6, which asks the narrower question twice more: when a teacher
 * drafts an offer's proposed times, and again for every one of those times when
 * the student accepts. It takes a duration rather than a gig on purpose, so an
 * offer whose sessions are longer than the gig's own can still be checked.
 */
export async function offeredSlot(input: {
  teacherProfileId: string;
  studentTimezone: string;
  durationMinutes: number;
  startISO: string;
  now: Date;
}): Promise<Slot | null> {
  /* The same window `slotsForGig` reads, bounded by the hard ceiling rather
     than by this teacher's own horizon, so the two cannot disagree about which
     blocked days are in scope. */
  const config = await availabilityFor(input.teacherProfileId, {
    from: utcDayKey(new Date(input.now.getTime() - MS_PER_DAY)),
    to: utcDayKey(new Date(input.now.getTime() + (MAX_HORIZON_DAYS + 3) * MS_PER_DAY)),
  });
  if (!config) return null;

  const offered = generateTeacherSlots({
    teacherTimezone: config.profile.timezone,
    studentTimezone: input.studentTimezone,
    rules: config.rules,
    exceptions: config.exceptions,
    busy: [],
    durationMinutes: input.durationMinutes,
    policy: config.policy,
    now: input.now,
  });

  return findSlot(offered.values(), input.startISO);
}

/** "Jayanath Perera" -> ["Jayanath", "Perera"]. PayHere insists on both. */
export function splitName(name: string): { firstName: string; lastName: string } {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: "Student", lastName: "-" };
  if (parts.length === 1) return { firstName: parts[0], lastName: "-" };
  return { firstName: parts[0], lastName: parts.slice(1).join(" ") };
}
