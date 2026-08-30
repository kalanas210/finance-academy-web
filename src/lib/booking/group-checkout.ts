import "server-only";

import { and, eq, ne } from "drizzle-orm";

import type {
  CheckoutErrorCode,
  PayHereCheckoutPayload,
  PayPalCheckoutPayload,
  SimulatedCheckoutPayload,
  StripeCheckoutPayload,
} from "@/lib/booking/api-types";
import {
  planFor,
  providerFor,
  simulatedReason,
  splitName,
  toCheckoutProvider,
  type StartCheckoutResult,
} from "@/lib/booking/checkout";
import { occurrenceById } from "@/lib/booking/groups";
import { attachProviderRef, takeHold } from "@/lib/booking/holds";
import { resolveStudentTimezone } from "@/lib/booking/timezones";
import type { AuthUser } from "@/lib/auth";
import { dbConfigured, getDb } from "@/lib/db";
import { bookings } from "@/lib/db/schema";
import { siteUrl } from "@/lib/email";
import {
  currencyFor,
  formatMinor,
  fromMinor,
  gigPrices,
  priceFor,
  splitCommission,
  toMinor,
} from "@/lib/money";
import { checkoutHash, formatAmount, isSandbox } from "@/lib/payhere";
import { paypalAvailableFor, paypalClientId } from "@/lib/paypal";
import type { RegionId } from "@/lib/regions";
import { canBook, isRestricted, isSuspended } from "@/lib/session";
import { requireStripe, stripeCurrency } from "@/lib/stripe";
import { bookableGig } from "@/lib/teacher-queries";

/**
 * Group checkout: a student books a SEAT of an already-scheduled occurrence,
 * through the same region checkout at the same per-currency gig price, never
 * a parallel checkout surface.
 *
 * A sibling of `startCheckout` (`src/lib/booking/checkout.ts`) rather than a
 * branch inside it, for exactly the reason `src/lib/chat/offer-checkout.ts`
 * is its own file: `checkout.ts` is shared with the PayPal work landing in
 * this same session, and two builders editing one function's body is a
 * textual merge collision waiting to happen. This module reuses every
 * exported helper `checkout.ts` already has (`providerFor`, `planFor`,
 * `toCheckoutProvider`, `splitName`, `simulatedReason`) and duplicates only
 * the provider-payload-building tail, which is the acknowledged, deliberate
 * cost of building two checkout entry points in parallel during the S7
 * build's four-slice plan (groups, payouts, PayPal, admin/QA, each built
 * against a shared contract by a different agent).
 *
 * Every rule `startCheckout` enforces still applies here, just against an
 * occurrence instead of a freshly-generated slot: the three consent gates,
 * money derived from the gig row and never from the request, and a single
 * `takeHold` call as the only thing standing between two students and the
 * same seat.
 */

/** Matches `checkout.ts`'s own cap. */
const NOTE_MAX_LENGTH = 500;

function refuse(
  error: CheckoutErrorCode,
  message: string,
  httpStatus: number,
): StartCheckoutResult {
  return { ok: false, error, message, httpStatus };
}

export type StartGroupCheckoutInput = {
  user: Pick<AuthUser, "id" | "name" | "email" | "status" | "consentStatus">;
  /** The occurrence's `lesson_sessions` id, from `GET /api/gigs/[gigId]/occurrences`. */
  lessonSessionId: string;
  /** The student's IANA zone. */
  timezone: string;
  /** Resolved once, on the STUDENT's request, by getRegion(). Never re-detected. */
  region: RegionId;
  note?: string;
  now?: Date;
};

export async function startGroupCheckout(
  input: StartGroupCheckoutInput,
): Promise<StartCheckoutResult> {
  /* 1. The consent gate, server side. Copied verbatim from `startCheckout`,
     including the wording, so an account blocked here reads the exact
     sentence it would have read booking a one-to-one lesson. */
  if (isSuspended(input.user)) {
    return refuse(
      "account_suspended",
      "This account is suspended, so booking is closed. Please get in touch and we will look into it with you.",
      403,
    );
  }
  if (isRestricted(input.user)) {
    return refuse(
      "consent_required",
      "A parent or guardian needs to approve your account before you can book a lesson. We have emailed them a consent link, and you can send it again from your account page.",
      403,
    );
  }
  if (!canBook(input.user)) {
    return refuse(
      "consent_required",
      "Your consent details are not recorded, so booking stays switched off. Please get in touch and we will sort it out with you.",
      403,
    );
  }

  if (!dbConfigured()) {
    return refuse(
      "database_unavailable",
      "Booking is temporarily unavailable. Please try again in a few minutes.",
      503,
    );
  }

  /* 2. The occurrence, and the gig and teacher behind it. `occurrenceById`
     answers null for a bad id or a missing session; `bookableGig` answers
     null for a gig that is not live or a teacher who is not publicly
     visible, exactly as `startCheckout` uses it. */
  const occurrence = await occurrenceById(input.lessonSessionId);
  if (!occurrence || occurrence.status === "cancelled") {
    return refuse(
      "gig_unavailable",
      "That class is not available to book right now. It may have been rescheduled or cancelled.",
      404,
    );
  }

  const found = await bookableGig(occurrence.gigId);
  if (!found) {
    return refuse(
      "gig_unavailable",
      "That lesson is not available to book right now. It may have been paused, or the teacher may have taken their profile down.",
      404,
    );
  }

  /* Belt and suspenders, not load-bearing: `occurrenceById` already scopes
     its own query to `gigs.type = 'group'`, so this can never actually
     trigger. It stays because a gig's type can be edited after occurrences
     already exist against it, and the day someone loosens that SQL filter
     without noticing this is the second, independent place the same
     invariant is checked. */
  if (found.gig.type !== "group") {
    return refuse(
      "gig_unavailable",
      "That class is not available to book right now. Please check the teacher's other lessons.",
      404,
    );
  }

  /* `occurrencesForGig`'s default filter already excludes a past occurrence
     from the picker the browser reads, but this endpoint takes a lesson
     session id directly and must not trust that the id it was handed still
     names something in the future. */
  const now = input.now ?? new Date();
  if (occurrence.startsAt.getTime() <= now.getTime()) {
    return refuse(
      "slot_unavailable",
      "That class has already started or finished. Please choose another time.",
      409,
    );
  }

  /* 3. The money, derived from the gig row and nowhere else. Identical to
     `startCheckout`. */
  const region = input.region;
  const currency = currencyFor(region);

  let amountMinor: number;
  try {
    amountMinor = toMinor(priceFor(region, gigPrices(found.gig)));
  } catch (error) {
    console.error(
      `[group-checkout] gig ${found.gig.id} has an unusable ${currency} price for region ${region}:`,
      error,
    );
    return refuse(
      "price_unavailable",
      "This lesson does not have a usable price for your region yet. Please try another region, or contact us and we will sort it out.",
      409,
    );
  }

  const { commissionMinor } = splitCommission(amountMinor);
  const timezone = resolveStudentTimezone(input.timezone, region);

  /* 4. The courtesy capacity and duplicate-seat checks. Neither is the
     authoritative guard: `occurrence.seatsRemaining` can be a few seconds
     stale, and the real capacity check is the row-locked count inside
     `fulfilPayment`. What this step buys is a fast, honest refusal before a
     student is sent to a payment provider for a seat that is very likely
     already gone, and before letting the same student hold two seats of one
     class at once. */
  if (occurrence.seatsRemaining <= 0) {
    return refuse(
      "slot_taken",
      "This class is full. Please choose another time, or ask your teacher when the next one runs.",
      409,
    );
  }

  const db = getDb();
  if (db) {
    const [existingSeat] = await db
      .select({ id: bookings.id })
      .from(bookings)
      .where(
        and(
          eq(bookings.lessonSessionId, occurrence.lessonSessionId),
          eq(bookings.studentId, input.user.id),
          ne(bookings.status, "cancelled"),
        ),
      )
      .limit(1);

    if (existingSeat) {
      return refuse(
        "slot_taken",
        "You already have a seat in this class. Check your account for the booking.",
        409,
      );
    }
  }

  /* 5. Provider, and its configuration, before anything is reserved. */
  const provider = providerFor(region, amountMinor);
  const plan = planFor(provider);
  if (!plan.ok) {
    return refuse("provider_unavailable", plan.message, 503);
  }

  /* 6. Reserve the seat. A group seat hold, not an exclusive slot hold: it
     falls outside `booking_holds_slot_uidx` entirely, so any number of other
     students can hold seats of this same occurrence at once, and
     `booking_holds_seat_uidx` is what stops THIS student holding two. */
  const note = input.note?.trim().slice(0, NOTE_MAX_LENGTH) || null;

  const held = await takeHold({
    gigId: found.gig.id,
    teacherProfileId: found.teacher.id,
    studentId: input.user.id,
    startsAt: occurrence.startsAt,
    endsAt: occurrence.endsAt,
    durationMinutes: found.gig.durationMinutes,
    timezone,
    region,
    currency,
    amountMinor,
    commissionMinor,
    provider,
    note,
    exclusive: false,
    lessonSessionId: occurrence.lessonSessionId,
  });

  if (!held.ok) {
    return held.reason === "slot_taken"
      ? refuse(
          "slot_taken",
          "Someone else has just taken the last seat. Please choose another time.",
          409,
        )
      : refuse(
          "too_many_holds",
          "You already have a few times held while you finish paying. Please complete or leave one of those before holding another.",
          409,
        );
  }

  const hold = held.hold;

  /*
   * From here on the HOLD is the source of truth, not the values computed
   * above, for the same reason `startCheckout` treats it that way: a reused
   * hold (this student re-entering checkout for the same seat) carries
   * whatever amount, currency and provider were frozen when they were first
   * quoted, and a PaymentIntent may already exist under this reference.
   */
  const effective =
    hold.provider === provider ? plan : planFor(toCheckoutProvider(hold.provider));
  if (!effective.ok) {
    return refuse("provider_unavailable", effective.message, 503);
  }

  const reference = hold.reference;
  const returnUrl = `${siteUrl()}/checkout/confirmed/${reference}`;

  let stripePayload: StripeCheckoutPayload | undefined;
  let payherePayload: PayHereCheckoutPayload | undefined;
  let simulatedPayload: SimulatedCheckoutPayload | undefined;
  let paypalPayload: PayPalCheckoutPayload | undefined;

  try {
    if (effective.provider === "stripe") {
      const stripe = requireStripe();
      const paymentIntent = await stripe.paymentIntents.create(
        {
          amount: hold.amountMinor,
          currency: stripeCurrency(hold.currency),
          automatic_payment_methods: { enabled: true },
          description: `${found.gig.title} with ${found.teacher.displayName}`,
          metadata: {
            reference,
            gig_id: found.gig.id,
            teacher_profile_id: found.teacher.id,
            student_id: input.user.id,
            region: hold.region,
            lesson_session_id: occurrence.lessonSessionId,
          },
        },
        { idempotencyKey: `intent-${reference}` },
      );

      if (!paymentIntent.client_secret) {
        throw new Error(`PaymentIntent ${paymentIntent.id} came back with no client secret`);
      }

      await attachProviderRef(reference, paymentIntent.id);

      stripePayload = {
        publishableKey: effective.publishableKey,
        clientSecret: paymentIntent.client_secret,
        returnUrl,
      };

      /* PayPal, additive, mirroring `startCheckout`'s own tail: a second way
         to pay the very same hold Stripe's PaymentIntent above was just
         created for, offered only where `paypalAvailableFor` allows it. No
         order is created here; that happens lazily at `/api/paypal/create`
         the moment the reader clicks the button. */
      if (paypalAvailableFor(hold.region)) {
        const clientId = paypalClientId();
        if (clientId) {
          paypalPayload = { clientId, currency: hold.currency };
        }
      }
    } else if (effective.provider === "payhere") {
      const major = fromMinor(hold.amountMinor);
      const { firstName, lastName } = splitName(input.user.name ?? "");

      await attachProviderRef(reference, reference);

      payherePayload = {
        sandbox: isSandbox(),
        merchantId: effective.merchantId,
        orderId: reference,
        amount: formatAmount(major),
        currency: hold.currency,
        hash: checkoutHash({ orderId: reference, amount: major, currency: hold.currency }),
        notifyUrl: `${siteUrl()}/api/payhere/notify`,
        returnUrl,
        cancelUrl: `${siteUrl()}/checkout/${found.gig.id}`,
        items: found.gig.title,
        firstName,
        lastName,
        email: input.user.email,
        phone: "",
        address: "-",
        city: "Colombo",
        country: "Sri Lanka",
      };
    } else {
      simulatedPayload = {
        reason:
          effective.provider === "manual"
            ? "This class is free at the price your teacher set for your region, so there is nothing to pay. Confirming books your seat straight away."
            : simulatedReason(hold.region),
        confirmUrl: `/api/checkout/${reference}/simulate`,
      };
    }
  } catch (error) {
    console.error(`[group-checkout] ${effective.provider} intent failed for ${reference}:`, error);
    /* The hold is deliberately not released here, for the same reason
       `startCheckout` leaves it: a throw can arrive after the provider has
       already created the intent, and freeing the seat would let a second
       student take it while this one can still pay for it. */
    return refuse(
      "provider_unavailable",
      "We could not start the payment just now. Your seat is held for a few more minutes, so please try again.",
      503,
    );
  }

  return {
    ok: true,
    intent: {
      reference,
      provider: effective.provider,
      region: hold.region,
      currency: hold.currency,
      amountMinor: hold.amountMinor,
      amountLabel: formatMinor(hold.amountMinor, hold.currency),
      startsAt: hold.startsAt.toISOString(),
      endsAt: hold.endsAt.toISOString(),
      timezone: hold.timezone,
      expiresAt: hold.expiresAt.toISOString(),
      gig: {
        id: found.gig.id,
        title: found.gig.title,
        subject: found.gig.subject,
        durationMinutes: found.gig.durationMinutes,
      },
      teacher: {
        slug: found.teacher.slug,
        displayName: found.teacher.displayName,
        timezone: found.teacher.timezone,
      },
      ...(stripePayload ? { stripe: stripePayload } : {}),
      ...(payherePayload ? { payhere: payherePayload } : {}),
      ...(simulatedPayload ? { simulated: simulatedPayload } : {}),
      ...(paypalPayload ? { paypal: paypalPayload } : {}),
    },
  };
}
