import "server-only";

import { availabilityFor, slotsForGig } from "@/lib/availability-queries";
import type {
  CheckoutErrorCode,
  CheckoutIntentResponse,
  CheckoutProvider,
  PayHereCheckoutPayload,
  SimulatedCheckoutPayload,
  StripeCheckoutPayload,
} from "@/lib/booking/api-types";
import { attachProviderRef, takeHold } from "@/lib/booking/holds";
import { generateTeacherSlots, MAX_HORIZON_DAYS, type Slot } from "@/lib/booking/slots";
import { resolveStudentTimezone } from "@/lib/booking/timezones";
import type { AuthUser } from "@/lib/auth";
import { dbConfigured } from "@/lib/db";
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
import { checkoutHash, formatAmount, isSandbox, payhereConfigured } from "@/lib/payhere";
import type { RegionId } from "@/lib/regions";
import { canBook, isRestricted, isSuspended } from "@/lib/session";
import {
  requireStripe,
  stripeConfigured,
  stripeCurrency,
  stripePublishableKey,
} from "@/lib/stripe";
import { bookableGig } from "@/lib/teacher-queries";

/**
 * One checkout intent, from "this student clicked a time" to "here is what the
 * browser needs to pay".
 *
 * The order of operations in `startCheckout` is the whole design. Authorise,
 * then read the gig, then derive the money from the gig row, then re-derive
 * the slot grid and refuse a start that is not in it, then reserve the slot,
 * and only then talk to a payment provider. Every one of those steps happens
 * on the server with values read from the database.
 *
 * What the browser sends is a gig id, an instant and a time zone. It does not
 * send a price, a currency, a region, a commission or a teacher, and none of
 * those is ever read from the request body. A student who edits the request
 * changes which lesson they are buying, never what it costs.
 *
 * The slot re-derivation deserves its own sentence, because it is the guard
 * that is easiest to leave out: the grid is rebuilt here through the SAME
 * `slotsForGig` the availability endpoint serves, and the posted start must
 * appear in it. Trusting the posted instant would let a student book 3am on a
 * day the teacher blocked, and the teacher would find out when the reminder
 * arrived.
 */

/** A note to the teacher is a courtesy, not a document. */
const NOTE_MAX_LENGTH = 500;

const MS_PER_DAY = 86_400_000;

/** The UTC calendar date of an instant, which is how the date column is keyed. */
function utcDayKey(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

export type StartCheckoutInput = {
  user: Pick<AuthUser, "id" | "name" | "email" | "status" | "consentStatus">;
  gigId: string;
  startISO: string;
  /** The student's IANA zone, as reported by the browser. */
  timezone: string;
  /** Resolved once, on the STUDENT's request, by getRegion(). Never re-detected. */
  region: RegionId;
  note?: string;
  now?: Date;
};

export type StartCheckoutResult =
  | { ok: true; intent: CheckoutIntentResponse }
  | { ok: false; error: CheckoutErrorCode; message: string; httpStatus: number };

function refuse(
  error: CheckoutErrorCode,
  message: string,
  httpStatus: number,
): StartCheckoutResult {
  return { ok: false, error, message, httpStatus };
}

/**
 * Narrows the database's payment_provider enum to the four S4 knows about.
 *
 * `paypal` is a later session and nothing in this flow ever writes it, but the
 * column can hold it, so the read side has to say what it would do rather than
 * cast the problem away. `manual` is the honest answer: a hold marked paypal
 * has no S4 payment path, and treating it as a free confirmation is closer to
 * the truth than pretending it is a card.
 */
export function toCheckoutProvider(value: string): CheckoutProvider {
  switch (value) {
    case "stripe":
      return "stripe";
    case "payhere":
      return "payhere";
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

export async function startCheckout(input: StartCheckoutInput): Promise<StartCheckoutResult> {
  const now = input.now ?? new Date();

  /* 1. The consent gate, server side.
     Decision D12 puts canBook() in exactly three places and this is the one
     that matters: the checkout page can be bypassed by posting straight at the
     API, and fulfilment deliberately does not re-check, so a 13-15 account
     whose parent has not approved is stopped here or not at all.
     canBook() refuses all three states below on its own. They are told apart
     only so the reader is given the sentence that fits their account, which is
     the same three-way split the account page already makes. */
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
    /* Active, not restricted, and still no recorded approval. Signup cannot
       produce this, so promising the reader that a consent email is on its way
       would be a guess. The account page words the same state the same way. */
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

  /* 2. The gig and its teacher. `bookableGig` already refuses a gig that is
     not live and a teacher who is not approved and live, so anything it hands
     back is genuinely on sale. */
  const found = await bookableGig(input.gigId);
  if (!found) {
    return refuse(
      "gig_unavailable",
      "That lesson is not available to book right now. It may have been paused, or the teacher may have taken their profile down.",
      404,
    );
  }

  if (found.gig.type !== "one_on_one") {
    return refuse(
      "group_not_supported",
      "Group classes are not open for booking yet. One to one lessons with this teacher can be booked now.",
      409,
    );
  }

  /* 3. The money, derived from the gig row and nowhere else.
     `input.region` was resolved once from the student's own request. It is
     never re-detected after this point, and in particular the webhook cannot
     detect it at all: it is frozen onto the hold below. */
  const region = input.region;
  const currency = currencyFor(region);

  let amountMinor: number;
  try {
    amountMinor = toMinor(priceFor(region, gigPrices(found.gig)));
  } catch (error) {
    /* toMinor throws above int4 max, which a fat-fingered rupee price reaches
       easily. Failing here means it fails before anyone pays, rather than
       inside the webhook after the card has been charged. */
    console.error(
      `[checkout] gig ${found.gig.id} has an unusable ${currency} price for region ${region}:`,
      error,
    );
    return refuse(
      "price_unavailable",
      "This lesson does not have a usable price for your region yet. Please try another region, or contact us and we will sort it out.",
      409,
    );
  }

  const { commissionMinor } = splitCommission(amountMinor);

  /* 4. Re-derive the teacher's calendar and refuse a start it does not offer.
     `slotsForGig` is the same read the public availability endpoint serves,
     run with the same `now`, so what the student saw and what is checked here
     come out of one function rather than two implementations of one rule. */
  const timezone = resolveStudentTimezone(input.timezone, region);
  const grid = await slotsForGig({ gigId: found.gig.id, studentTimezone: timezone, now });
  if (!grid) {
    return refuse(
      "gig_unavailable",
      "That lesson is not available to book right now. It may have been paused, or the teacher may have taken their profile down.",
      404,
    );
  }

  /* The grid the student was shown, first, so the common path is answered by
     the very object the availability endpoint serves. */
  let slot = findSlot(Object.values(grid.days), input.startISO);

  /* Missing from the grid means one of two things, and they need different
     answers: the teacher does not offer that instant at all, or somebody is
     holding it. Only the engine can tell them apart, and the holder may well
     be this student re-submitting their own checkout. */
  if (!slot) {
    slot = await offeredSlot({
      teacherProfileId: found.teacher.id,
      studentTimezone: timezone,
      durationMinutes: found.gig.durationMinutes,
      startISO: input.startISO,
      now,
    });
  }

  if (!slot) {
    return refuse(
      "slot_unavailable",
      "That time is no longer being offered. Please pick another one from the calendar.",
      409,
    );
  }

  /* 5. Provider, and its configuration, before anything is reserved. */
  const provider = providerFor(region, amountMinor);
  const plan = planFor(provider);
  if (!plan.ok) {
    return refuse("provider_unavailable", plan.message, 503);
  }

  /* 6. Reserve the slot. This is the only thing standing between two students
     and the same lesson, and it is a single statement against a unique index
     rather than a check followed by a write. */
  const note = input.note?.trim().slice(0, NOTE_MAX_LENGTH) || null;

  const held = await takeHold({
    gigId: found.gig.id,
    teacherProfileId: found.teacher.id,
    studentId: input.user.id,
    startsAt: new Date(slot.start),
    endsAt: new Date(slot.end),
    durationMinutes: found.gig.durationMinutes,
    timezone,
    region,
    currency,
    amountMinor,
    commissionMinor,
    provider,
    note,
  });

  if (!held.ok) {
    return held.reason === "slot_taken"
      ? refuse(
          "slot_taken",
          "Someone else has just taken that time. Please pick another one.",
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
   * The row that came back must not belong to a custom plan.
   *
   * `takeHold` reuses this student's own live pending hold on the same slot and
   * gig, and reuse deliberately leaves the amount, the currency, the provider and
   * the offer id alone: they were frozen when the student was first quoted, and
   * rewriting them would silently repoint an in-flight PaymentIntent at a
   * different figure. Right for an ordinary checkout, wrong here: the row handed
   * back may be one session of a plan the student has already accepted, carrying
   * a per-session share rather than the gig price. Charging that share would send
   * the capture down `fulfilOfferPayment`, where it fails the plan's own total
   * and books nothing at all; on a keyless install the simulated confirm goes the
   * other way and books the WHOLE plan for the price of one lesson.
   *
   * `startOfferCheckout` already refuses the mirror image of this (a plan accept
   * that gets an ordinary hold back). This is the other direction, and both
   * refuse before any money moves rather than trying to fix the row.
   */
  if (hold.offerId) {
    return refuse(
      "slot_taken",
      "You already have that time held as part of a custom plan. Please finish or leave that checkout, then book this lesson on its own.",
      409,
    );
  }

  /*
   * From here on the HOLD is the source of truth, not the values computed
   * above.
   *
   * A student who re-enters checkout for a slot they already hold gets their
   * own row back with its original amount, currency, region and provider. Any
   * of those can have moved in the meantime: the teacher may have edited the
   * price, the region cookie may have been flipped, keys may have been added
   * to the environment. The row is what fulfilment will check the provider's
   * message against, and for Stripe there may already be a PaymentIntent
   * created under this reference, so charging anything else would guarantee an
   * amount_mismatch rejection on a payment that really happened.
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

  try {
    if (effective.provider === "stripe") {
      const stripe = requireStripe();
      const paymentIntent = await stripe.paymentIntents.create(
        {
          amount: hold.amountMinor,
          currency: stripeCurrency(hold.currency),
          automatic_payment_methods: { enabled: true },
          description: `${found.gig.title} with ${found.teacher.displayName}`,
          /* Read back for reconciliation only. Fulfilment identifies the hold
             by our own reference, never by anything Stripe echoes. */
          metadata: {
            reference,
            gig_id: found.gig.id,
            teacher_profile_id: found.teacher.id,
            student_id: input.user.id,
            region: hold.region,
          },
        },
        /* A double click, or a retry after a timeout, must not mint two
           PaymentIntents for one held slot. */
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
    } else if (effective.provider === "payhere") {
      /* PayHere signs MAJOR units with two decimals, and the exact string that
         is hashed is the exact string that must be posted. Handing it minor
         units would sign a charge one hundred times too large. */
      const major = fromMinor(hold.amountMinor);
      const { firstName, lastName } = splitName(input.user.name ?? "");

      /* There is no order id separate from the reference: one value travels to
         PayHere, comes back on the notify, and becomes bookings.reference. */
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
        /* Checkout collects no phone or postal address, so these carry the
           placeholders the retired wizard used rather than inventing details
           about a child. PayHere treats them as billing hints, not as the
           payer's identity. */
        phone: "",
        address: "-",
        city: "Colombo",
        country: "Sri Lanka",
      };
    } else {
      simulatedPayload = {
        reason:
          effective.provider === "manual"
            ? "This lesson is free at the price your teacher set for your region, so there is nothing to pay. Confirming books the time straight away."
            : simulatedReason(hold.region),
        confirmUrl: `/api/checkout/${reference}/simulate`,
      };
    }
  } catch (error) {
    console.error(`[checkout] ${effective.provider} intent failed for ${reference}:`, error);
    /*
     * The hold is deliberately NOT released here.
     *
     * A throw can arrive after the provider has already created the intent
     * (a timeout on the response rather than on the request), and freeing the
     * slot would let a second student book a time the first can still pay
     * for. The student can simply try again, which reuses this same hold and
     * this same reference; anyone else waits the fifteen minutes the hold
     * lasts. Blocking one slot for a quarter of an hour is a much smaller
     * failure than charging two people for it.
     */
    return refuse(
      "provider_unavailable",
      "We could not start the payment just now. Your time is held for a few more minutes, so please try again.",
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
    },
  };
}
