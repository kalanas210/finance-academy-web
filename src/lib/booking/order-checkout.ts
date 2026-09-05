import "server-only";

import type { AuthUser } from "@/lib/auth";
import { courseForCheckout } from "@/lib/courses-queries";
import { dbConfigured, requireDb } from "@/lib/db";
import { orders } from "@/lib/db/schema";
import { siteUrl } from "@/lib/email";
import { currencyFor, gigPrices, priceFor, splitCommission, toMinor } from "@/lib/money";
import { getRegion } from "@/lib/region-server";
import type { Currency, RegionId } from "@/lib/regions";
import { bookingReference } from "@/lib/booking/reference";
import { canBook, isRestricted, isSuspended } from "@/lib/session";
import { requireStripe, stripeConfigured, stripeCurrency, stripePublishableKey } from "@/lib/stripe";

/**
 * `startCheckout` (`src/lib/booking/checkout.ts`), rewritten for the
 * admin-arranged model: a student buys a COURSE and a number of HOURS, with no
 * teacher and no time chosen yet. No slot to reserve, no hold to take -
 * "reserving" here means nothing more than minting the `orders` row before the
 * PaymentIntent is created, so a webhook that lands before this function
 * returns still has a row to find by reference.
 *
 * The order of operations mirrors `startCheckout`'s own discipline even where
 * the steps themselves are new: authorise, then re-read the course from the
 * database, then re-validate the hours, then derive the money from the course
 * row and NEVER from the request, then talk to Stripe last. Nothing the
 * browser sends here is authoritative: `courseId` says which course, `hours`
 * says how many, and neither the price nor the currency nor the region is
 * ever read from the request body.
 */

/** Flagged, not client-confirmed: BUILD-PLAYBOOK-V2.md's OQ5 leaves the exact
    bound undecided. Kept in sync by hand with the matching constants in
    `src/components/checkout/course-order-form.tsx`, which cannot import
    these directly because that component is a client bundle and this module
    is server-only. */
export const MIN_HOURS = 1;
export const MAX_HOURS = 50;
export const HOURS_STEP = 0.5;

/** A note to whoever assigns the teacher is a courtesy, not a document.
    Matches `course-order-form.tsx`'s own `maxLength={2000}` on the textarea,
    which a request straight to this route (bypassing the form) would
    otherwise ignore entirely, same as `checkout.ts`'s old `NOTE_MAX_LENGTH`
    truncated a booking note before this pivot. */
const COMMENT_MAX_LENGTH = 2000;

/**
 * Relocated from the now-deleted `booking/api-types.ts` (S12): the shape
 * Stripe Elements needs to mount, unchanged since S9. `course-order-form.tsx`
 * and `stripe-payment.tsx` both import it from here now, as the type's one
 * surviving owner.
 */
export type StripeCheckoutPayload = {
  publishableKey: string;
  clientSecret: string;
  returnUrl: string;
};

export type StartOrderCheckoutInput = {
  user: Pick<AuthUser, "id" | "status" | "consentStatus">;
  courseId: string;
  hours: number;
  comment?: string;
};

export type OrderCheckoutErrorCode =
  | "consent_required"
  | "account_suspended"
  | "course_unavailable"
  | "invalid_hours"
  | "price_unavailable"
  | "provider_unavailable"
  | "database_unavailable";

export type StartOrderCheckoutResult =
  | { ok: true; reference: string; provider: "stripe"; stripe: StripeCheckoutPayload }
  /** No keys configured: the order row exists and is `pending_payment`, same
      as the Stripe branch, but there is no PaymentIntent to confirm. The
      caller (course-order-form.tsx) posts straight to
      `/api/orders/[reference]/simulate` instead of mounting `<StripePayment>`. */
  | { ok: true; reference: string; provider: "simulated" }
  | { ok: false; error: OrderCheckoutErrorCode; message: string; httpStatus: number };

function refuse(
  error: OrderCheckoutErrorCode,
  message: string,
  httpStatus: number,
): StartOrderCheckoutResult {
  return { ok: false, error, message, httpStatus };
}

/** postgres.js puts the SQLSTATE on the error object. 23505 is unique_violation.
    A third copy of this same three-line check: `booking/holds.ts` and
    `payouts.ts` each already carry their own rather than sharing an export,
    and this follows that precedent instead of inventing a shared module for
    three lines. */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

/** A finite number, in [MIN_HOURS, MAX_HOURS], landing on a half-hour step. */
function validHours(hours: number): boolean {
  if (!Number.isFinite(hours)) return false;
  if (hours < MIN_HOURS || hours > MAX_HOURS) return false;
  /* Rounding to the nearest thousandth before comparing, because a value that
     travelled through JSON as 1.5 can arrive as 1.4999999999999998. */
  const steps = hours / HOURS_STEP;
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}

async function insertOrderRow(input: {
  reference: string;
  studentId: string;
  courseId: string;
  hours: number;
  comment: string | null;
  region: RegionId;
  currency: Currency;
  amountMinor: number;
  commissionMinor: number;
}): Promise<string> {
  const [row] = await requireDb()
    .insert(orders)
    .values({
      reference: input.reference,
      studentId: input.studentId,
      courseId: input.courseId,
      hoursPurchased: input.hours,
      comment: input.comment,
      region: input.region,
      currency: input.currency,
      amountMinor: input.amountMinor,
      commissionMinor: input.commissionMinor,
      paymentMethod: "stripe",
      status: "pending_payment",
    })
    .returning({ id: orders.id });
  return row.id;
}

export async function startOrderCheckout(
  input: StartOrderCheckoutInput,
): Promise<StartOrderCheckoutResult> {
  if (!dbConfigured()) {
    return refuse(
      "database_unavailable",
      "Checkout is temporarily unavailable. Please try again in a few minutes.",
      503,
    );
  }

  /* The consent gate, server side. Same three-way split and same wording
     pattern as `checkout.ts`'s `startCheckout`, so a student is never told two
     different things about the same account depending on which flow refused
     them. */
  if (isSuspended(input.user)) {
    return refuse(
      "account_suspended",
      "This account is suspended, so buying a course is closed. Please get in touch and we will look into it with you.",
      403,
    );
  }
  if (isRestricted(input.user)) {
    return refuse(
      "consent_required",
      "A parent or guardian needs to approve your account before you can buy a course. We have emailed them a consent link, and you can send it again from your account page.",
      403,
    );
  }
  if (!canBook(input.user)) {
    return refuse(
      "consent_required",
      "Your consent details are not recorded, so buying a course stays switched off. Please get in touch and we will sort it out with you.",
      403,
    );
  }

  /* The course, re-read from the database. `courseForCheckout` answers null
     for anything retired, so a crafted id for a course an admin has taken off
     sale cannot be bought even if a page somewhere still links to it. */
  const course = await courseForCheckout(input.courseId);
  if (!course) {
    return refuse(
      "course_unavailable",
      "That course is not available to buy right now. It may have been retired.",
      404,
    );
  }

  if (!validHours(input.hours)) {
    return refuse(
      "invalid_hours",
      `Please choose between ${MIN_HOURS} and ${MAX_HOURS} hours, in half-hour steps.`,
      400,
    );
  }

  /* The server's own resolution, never the client's: a webhook cannot read a
     cookie or a country header, so the region is frozen here, once, exactly
     as `startCheckout` freezes it onto the hold. */
  const region = await getRegion();
  const currency = currencyFor(region);

  let amountMinor: number;
  try {
    amountMinor = toMinor(priceFor(region, gigPrices(course)) * input.hours);
  } catch (error) {
    console.error(
      `[order-checkout] course ${course.id} has an unusable ${currency} price for region ${region}:`,
      error,
    );
    return refuse(
      "price_unavailable",
      "This course does not have a usable price for your region yet. Please try another region, or contact us and we will sort it out.",
      409,
    );
  }

  const { commissionMinor } = splitCommission(amountMinor);

  /* Decided BEFORE anything is written, exactly like `providerFor`/`planFor`
     in `checkout.ts`: whether this checkout runs for real or in the labelled
     simulated mode is a fact about the environment, not something discovered
     partway through. A half-configured Stripe (a secret key with no
     publishable key) is treated the same as no key at all, per
     `planFor("stripe")`'s own precedent - a PaymentIntent the browser cannot
     confirm is worse than one that was never created. `simulated` is
     evaluated once, here, and never re-derived below: `publishableKey` being
     non-null for the rest of this function IS the "not simulated" case, so
     there is nothing left to branch on twice. */
  const publishableKey = stripePublishableKey();
  const simulated = !stripeConfigured() || !publishableKey;

  /* Mint the reference, then the order row. Retried once on a reference
     collision, matching `bookingReference`'s own documented convention
     (`booking_holds.reference` / `bookings.reference`; `orders.reference` is
     the same alphabet and the same uniqueness discipline). */
  let reference = bookingReference();
  let orderId: string;
  try {
    orderId = await insertOrderRow({
      reference,
      studentId: input.user.id,
      courseId: course.id,
      hours: input.hours,
      comment: input.comment?.trim().slice(0, COMMENT_MAX_LENGTH) || null,
      region,
      currency,
      amountMinor,
      commissionMinor,
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    reference = bookingReference();
    orderId = await insertOrderRow({
      reference,
      studentId: input.user.id,
      courseId: course.id,
      hours: input.hours,
      comment: input.comment?.trim().slice(0, COMMENT_MAX_LENGTH) || null,
      region,
      currency,
      amountMinor,
      commissionMinor,
    });
  }

  /* No keys at all: the order row above is real (a `pending_payment` row a
     student can see on their account page and an admin can see in the
     queue), but there is no PaymentIntent to create. The caller confirms it
     through `/api/orders/[reference]/simulate`, which re-checks this exact
     condition itself before calling `fulfilOrderPayment` - so a key added
     between this response and that click is caught rather than silently
     skipped. */
  if (simulated || !publishableKey) {
    return { ok: true, reference, provider: "simulated" };
  }

  try {
    const stripe = requireStripe();
    const paymentIntent = await stripe.paymentIntents.create(
      {
        amount: amountMinor,
        currency: stripeCurrency(currency),
        automatic_payment_methods: { enabled: true },
        /* No em dash: user-visible site copy never carries one, and this
           description can surface on a Stripe-hosted receipt. */
        description: `${course.name} (${input.hours}h)`,
        /* Read back for reconciliation only, and the one field nothing else
           in this codebase sets: `kind: "order"` is what the Stripe webhook
           uses to route this intent to `fulfilOrderPayment` instead of the
           gig/group/offer path through `fulfilPayment`. */
        metadata: {
          reference,
          kind: "order",
          order_id: orderId,
          course_id: course.id,
          student_id: input.user.id,
          region,
        },
      },
      /* A double click, or a retry after a timeout, must not mint two
         PaymentIntents for one order. */
      { idempotencyKey: `order-intent-${reference}` },
    );

    if (!paymentIntent.client_secret) {
      throw new Error(`PaymentIntent ${paymentIntent.id} came back with no client secret`);
    }

    return {
      ok: true,
      reference,
      provider: "stripe",
      stripe: {
        publishableKey,
        clientSecret: paymentIntent.client_secret,
        /* Order-specific, deliberately NOT /checkout/confirmed/<reference>:
           that page stays reserved for the gig/group/offer flows (see
           BUILD-PLAYBOOK-V2.md §9's S9 entry). */
        returnUrl: `${siteUrl()}/account/orders/${reference}`,
      },
    };
  } catch (error) {
    console.error(`[order-checkout] stripe intent failed for ${reference}:`, error);
    /* The order row is deliberately NOT cancelled here, for the same reason
       `startCheckout` leaves a hold in place on this branch: a throw can
       arrive after Stripe already created the intent, and the student can
       simply try again against the same reference. */
    return refuse(
      "provider_unavailable",
      "We could not start the payment just now. Please try again in a moment.",
      503,
    );
  }
}
