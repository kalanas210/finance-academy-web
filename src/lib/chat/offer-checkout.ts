import "server-only";

import { eq } from "drizzle-orm";

import type {
  CheckoutErrorCode,
  CheckoutProvider,
  PayHereCheckoutPayload,
  SimulatedCheckoutPayload,
  StripeCheckoutPayload,
} from "@/lib/booking/api-types";
import {
  planFor,
  providerFor,
  simulatedReason,
  splitName,
  toCheckoutProvider,
} from "@/lib/booking/checkout";
import { attachProviderRef, takeHold } from "@/lib/booking/holds";
import { resolveStudentTimezone } from "@/lib/booking/timezones";
import { bookingDateLabel, bookingTimeLabel } from "@/components/bookings/booking-list";
import type { AuthUser } from "@/lib/auth";
import { chatConsentRefusal } from "@/lib/chat/access";
import { offeredSlotsFor, offerSessionAmounts, MAX_OFFER_SESSIONS } from "@/lib/chat/offers";
import { dbConfigured, requireDb } from "@/lib/db";
import { conversations, offers, teacherProfiles, type BookingHold } from "@/lib/db/schema";
import { siteUrl } from "@/lib/email";
import { currencyFor, formatMinor, fromMinor } from "@/lib/money";
import { checkoutHash, formatAmount, isSandbox } from "@/lib/payhere";
import type { Currency, RegionId } from "@/lib/regions";
import { requireStripe, stripeCurrency } from "@/lib/stripe";
import { bookableGig, isUuid } from "@/lib/teacher-queries";

/**
 * Accepting a custom offer: one payment, several lessons.
 *
 * This is S4's checkout with one thing changed and everything else deliberately
 * identical. The change is that an offer reserves N slots against ONE provider
 * intent instead of one slot against one intent. Everything S4 established
 * survives: the money is derived on the server, the region is resolved once on
 * the student's own request and never re-detected, the provider is chosen and
 * its configuration checked BEFORE anything is reserved, and the slot grid is
 * re-derived from the teacher's real calendar rather than trusted.
 *
 * It cannot reuse `startCheckout`, and the reason is worth writing down: that
 * function derives its amount from `priceFor(region, gigPrices(gig))`, and an
 * offer's total is a figure the teacher typed for this particular student. So
 * the money comes from `offers.total_minor` instead, which is still a server row
 * and still never a request body. Everything else is imported from
 * `src/lib/booking/checkout.ts` rather than copied, which is why `planFor`,
 * `offeredSlot` and `splitName` are exported from there.
 *
 * ── One reference, N holds ───────────────────────────────────────────────────
 *
 * A provider echoes back exactly one string. The FIRST session's reference is
 * the one Stripe's metadata and PayHere's order id carry, and it is the one the
 * webhook receives. `booking_holds.offer_id` is what gets the payment handler
 * from that single reference to the other N-1 sessions; nothing is carried in a
 * custom field, because PayHere's `md5sig` does not cover one and an unsigned
 * field choosing which bookings to create would be a hole.
 *
 * ── Nothing here creates a booking ───────────────────────────────────────────
 *
 * Not a booking, not a lesson session, not a ledger row, not a payment. This
 * function reserves slots and hands the browser what it needs to pay.
 * `fulfilPayment` remains the only writer of those four tables, called once per
 * session by `fulfilOfferPayment` from the payment handler. That is S4's locked
 * rule and S6 does not add a fifth writer to it.
 */

export type OfferCheckoutErrorCode =
  | CheckoutErrorCode
  | "offer_unavailable"
  | "offer_expired"
  | "currency_mismatch"
  | "times_unavailable";

export type OfferSessionLine = {
  reference: string;
  /** ISO UTC. */
  startsAt: string;
  endsAt: string;
  amountMinor: number;
  /** Already formatted, e.g. "NZ$65". */
  amountLabel: string;
};

export type OfferCheckoutResponse = {
  offerId: string;
  /** The LEAD hold's reference: what the provider is told, and what comes back. */
  reference: string;
  provider: CheckoutProvider;
  region: RegionId;
  currency: Currency;
  totalMinor: number;
  totalLabel: string;
  sessionsCount: number;
  /** Chronological. `sessions[0]` is the lead. */
  sessions: OfferSessionLine[];
  timezone: string;
  /** ISO UTC. The earliest hold expiry. */
  expiresAt: string;
  teacher: { slug: string; displayName: string; timezone: string };
  gig: { id: string; title: string; subject: string; durationMinutes: number };
  stripe?: StripeCheckoutPayload;
  payhere?: PayHereCheckoutPayload;
  simulated?: SimulatedCheckoutPayload;
};

export type OfferCheckoutResult =
  | { ok: true; intent: OfferCheckoutResponse }
  | { ok: false; error: OfferCheckoutErrorCode; message: string; httpStatus: number };

export type OfferCheckoutErrorResponse = {
  error: OfferCheckoutErrorCode;
  /** Reader-facing. Sentence case, no em dashes. */
  message: string;
};

export type StartOfferCheckoutInput = {
  user: Pick<AuthUser, "id" | "name" | "email" | "status" | "consentStatus">;
  offerId: string;
  /** The student's IANA zone, as reported by the browser. */
  timezone: string;
  /** Resolved once, on the STUDENT's request, by getRegion(). Never re-detected. */
  region: RegionId;
  now?: Date;
};

function refuse(
  error: OfferCheckoutErrorCode,
  message: string,
  httpStatus: number,
): OfferCheckoutResult {
  return { ok: false, error, message, httpStatus };
}

/** "Tuesday 3 September 2026 at 5:30 PM", in the zone the student reads. */
function whenLabel(iso: string, timezone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return `${bookingDateLabel(at, timezone)} at ${bookingTimeLabel(at, timezone)}`;
}

export async function startOfferCheckout(
  input: StartOfferCheckoutInput,
): Promise<OfferCheckoutResult> {
  const now = input.now ?? new Date();

  /* 1. The consent gate, before anything else and in exactly the words the
     rest of the platform uses. A 13 to 15 account whose parent has not approved
     it cannot accept an offer, and this is where that is decided: the accept
     route and the checkout page can both be bypassed by posting straight at
     the API, and fulfilment deliberately does not re-check. */
  const consent = chatConsentRefusal(input.user);
  if (consent) {
    return refuse(
      consent.error === "account_suspended" ? "account_suspended" : "consent_required",
      consent.message,
      consent.httpStatus,
    );
  }

  if (!dbConfigured()) {
    return refuse(
      "database_unavailable",
      "Accepting a plan is temporarily unavailable. Please try again in a few minutes.",
      503,
    );
  }

  if (!isUuid(input.offerId)) {
    return refuse("offer_unavailable", "That plan could not be found.", 404);
  }

  /* 2. The offer, its conversation and its teacher. */
  const db = requireDb();

  const [row] = await db
    .select({
      offer: offers,
      studentId: conversations.studentId,
      conversationId: conversations.id,
      teacherProfileId: teacherProfiles.id,
      teacherSlug: teacherProfiles.slug,
      teacherName: teacherProfiles.displayName,
      teacherTimezone: teacherProfiles.timezone,
    })
    .from(offers)
    .innerJoin(conversations, eq(conversations.id, offers.conversationId))
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, offers.teacherProfileId))
    .where(eq(offers.id, input.offerId))
    .limit(1);

  /* Deliberately the student of this conversation and nobody else, admins
     included. An admin spending a child's money is not a moderation feature,
     the same way S5 refused an admin a lesson room url. */
  if (!row || row.studentId !== input.user.id) {
    return refuse("offer_unavailable", "That plan could not be found.", 404);
  }

  const offer = row.offer;

  if (offer.status !== "sent") {
    return refuse(
      "offer_unavailable",
      offer.status === "accepted"
        ? "This plan has already been paid for. Your lessons are on your bookings page."
        : "This plan is no longer open. Ask your teacher to send it again if you would still like it.",
      409,
    );
  }

  /* A null expiry means no expiry. The composer never writes one, but a row
     entered by hand may carry it and refusing it would be inventing a rule. */
  if (offer.expiresAt && offer.expiresAt.getTime() <= now.getTime()) {
    return refuse(
      "offer_expired",
      "This plan has expired. Ask your teacher to send it again and it will be here waiting.",
      409,
    );
  }

  if (offer.sessionsCount < 1 || offer.sessionsCount > MAX_OFFER_SESSIONS) {
    return refuse(
      "offer_unavailable",
      "This plan cannot be paid for as it stands. Ask your teacher to send it again.",
      409,
    );
  }

  /* 3. Currency, compared and never converted.
     `currencyFor(input.region)` is the currency of the region resolved from the
     student's OWN request; `offer.currency` was frozen when the teacher wrote
     the plan. If a student has moved region since asking, the honest answer is
     to say so and let the teacher re-price, not to apply an exchange rate this
     codebase deliberately does not have. */
  const regionCurrency = currencyFor(input.region);
  if (regionCurrency !== offer.currency) {
    return refuse(
      "currency_mismatch",
      `This plan is priced in ${offer.currency} and you are browsing in ${regionCurrency}. Switch back to the region you asked from, or ask your teacher to send the plan again in ${regionCurrency}.`,
      409,
    );
  }

  /* 4. The gig, which every session is a lesson of.
     `booking_holds.gig_id` is not null, so a plan with no lesson behind it can
     produce no hold and therefore no booking. The composer requires a gig
     precisely so this is unreachable; saying it plainly beats a 500. */
  if (!offer.gigId) {
    return refuse(
      "offer_unavailable",
      "This plan is missing the lesson it is for, so it cannot be paid for yet. Ask your teacher to send it again.",
      409,
    );
  }

  /* `bookableGig` is the single definition of a gig a student may check out:
     live, and its teacher approved and live. A teacher taken down since the
     plan was sent stops being payable at the same moment they stop being
     browsable, with no second definition to keep in step. */
  const bookable = await bookableGig(offer.gigId);

  if (!bookable || bookable.teacher.id !== row.teacherProfileId) {
    return refuse(
      "gig_unavailable",
      "The lesson behind this plan is not available right now. It may have been paused, or your teacher may have taken their profile down.",
      409,
    );
  }

  if (bookable.gig.type !== "one_on_one") {
    return refuse(
      "group_not_supported",
      "Group classes cannot be booked as a custom plan yet. Ask your teacher about one to one sessions instead.",
      409,
    );
  }

  /* 5. Every proposed time, re-derived against the teacher's real calendar.
     Asked with occupancy left out, exactly as `startCheckout` asks it: whether
     the teacher OFFERS the instant is the engine's question, and whether it is
     still free is `takeHold`'s unique index to answer in one statement. */
  const timezone = resolveStudentTimezone(input.timezone, input.region);

  const grid = await offeredSlotsFor({
    teacherProfileId: row.teacherProfileId,
    durationMinutes: offer.durationMinutes,
    studentTimezone: timezone,
    times: offer.proposedTimes ?? [],
    now,
  });

  if (grid.rejected.length > 0 || grid.slots.length !== offer.sessionsCount) {
    /*
     * Refused whole, never in part.
     *
     * A student paying for four of five sessions has bought something nobody
     * described to them, and the fifth would surface as a surprise refund
     * weeks later. Naming the times is what lets the teacher fix it: they can
     * see which one moved and send the plan again.
     */
    const named = grid.rejected.slice(0, 3).map((entry) => whenLabel(entry.iso, timezone));
    return refuse(
      "times_unavailable",
      named.length > 0
        ? `${named.join(", ")} ${named.length === 1 ? "is" : "are"} no longer on your teacher's calendar, so this plan cannot be booked as it stands. Ask them to send it again with times that still work.`
        : "The times in this plan are no longer on your teacher's calendar. Ask them to send it again.",
      409,
    );
  }

  /* 6. The provider and its configuration, BEFORE anything is reserved.
     A half-configured Stripe can create an intent the browser cannot confirm,
     and finding that out after N slots were held would block a teacher's
     calendar for fifteen minutes for nothing. */
  const provider = providerFor(input.region, offer.totalMinor);
  const plan = planFor(provider);
  if (!plan.ok) {
    return refuse("provider_unavailable", plan.message, 503);
  }

  /* 7. Reserve every session, in the order they run.
     The split is exact: the N amounts sum to `offers.total_minor` to the cent,
     because `fulfilOfferPayment` compares that sum against what the provider
     actually captured and refuses to create anything if they differ. */
  const amounts = offerSessionAmounts(offer.totalMinor, offer.sessionsCount);
  const held: BookingHold[] = [];

  for (let i = 0; i < grid.slots.length; i += 1) {
    const slot = grid.slots[i];
    const share = amounts[i];

    const result = await takeHold({
      gigId: bookable.gig.id,
      teacherProfileId: row.teacherProfileId,
      studentId: input.user.id,
      startsAt: new Date(slot.start),
      endsAt: new Date(slot.end),
      durationMinutes: offer.durationMinutes,
      timezone,
      region: input.region,
      currency: offer.currency,
      amountMinor: share.amountMinor,
      commissionMinor: share.commissionMinor,
      provider,
      note: `Custom plan, session ${i + 1} of ${offer.sessionsCount}.`,
      /* The link from the one reference a provider echoes back to all N
         sessions. Added to `booking_holds` by S6 for exactly this. */
      offerId: offer.id,
    });

    if (!result.ok) {
      /*
       * The whole accept fails and the holds already taken are NOT released.
       *
       * Releasing them would hand the teacher's calendar to whoever asked
       * next while this student is still reading the refusal, and they lapse
       * on their own in fifteen minutes anyway. Blocking a few slots for a
       * quarter of an hour is a far smaller failure than half a plan.
       */
      return result.reason === "slot_taken"
        ? refuse(
            "slot_unavailable",
            `${whenLabel(slot.start, timezone)} has just been taken by someone else, so this plan cannot be booked as it stands. Ask your teacher to send it again with another time.`,
            409,
          )
        : refuse(
            "too_many_holds",
            "You already have times held while you finish paying for something else. Please complete or leave that checkout, then try this plan again.",
            409,
          );
    }

    /*
     * A reused hold has to be one of OUR sessions.
     *
     * `takeHold` reuses this student's own live pending hold on the same slot
     * and gig, and reuse deliberately leaves the amount, the currency and the
     * provider alone: they were frozen when the student was first quoted, and
     * an in-flight payment must keep being checked against what it was quoted.
     * That is right for an ordinary checkout and wrong here, because the row
     * being reused might be a single-lesson checkout the student left open on
     * the same time, carrying the gig price rather than this plan's share. If
     * it is, the sum would not match what the provider captured and every
     * session would be rejected inside the webhook, after the card had been
     * charged. So it is caught here, before any money moves.
     */
    if (result.hold.offerId !== offer.id || result.hold.amountMinor !== share.amountMinor) {
      return refuse(
        "slot_unavailable",
        `You already have ${whenLabel(slot.start, timezone)} held from another checkout. Please finish or leave that one, then accept this plan again.`,
        409,
      );
    }

    held.push(result.hold);
  }

  /*
   * From here the HOLDS are the source of truth, not the values above.
   *
   * The same rule `startCheckout` follows and for the same reason: a student
   * re-entering this checkout gets their own rows back with the provider that
   * was frozen onto them, and there may already be a PaymentIntent under the
   * lead reference. Charging anything else would guarantee a rejection on a
   * payment that really happened.
   */
  const lead = held[0];
  const reference = lead.reference;

  const effective = lead.provider === provider ? plan : planFor(toCheckoutProvider(lead.provider));
  if (!effective.ok) {
    return refuse("provider_unavailable", effective.message, 503);
  }

  const sessions: OfferSessionLine[] = held.map((hold) => ({
    reference: hold.reference,
    startsAt: hold.startsAt.toISOString(),
    endsAt: hold.endsAt.toISOString(),
    amountMinor: hold.amountMinor,
    amountLabel: formatMinor(hold.amountMinor, hold.currency),
  }));

  /* The soonest any part of this plan stops being held is when the whole plan
     stops being payable, so the countdown the reader sees is the earliest. */
  const expiresAt = held.reduce(
    (earliest, hold) => (hold.expiresAt < earliest ? hold.expiresAt : earliest),
    held[0].expiresAt,
  );

  const returnUrl = `${siteUrl()}/checkout/confirmed/${reference}`;
  const cancelUrl = `${siteUrl()}/account/messages/${row.conversationId}`;

  let stripePayload: StripeCheckoutPayload | undefined;
  let payherePayload: PayHereCheckoutPayload | undefined;
  let simulatedPayload: SimulatedCheckoutPayload | undefined;

  try {
    if (effective.provider === "stripe") {
      const stripe = requireStripe();
      const paymentIntent = await stripe.paymentIntents.create(
        {
          /* One charge for the whole plan. The per-session split lives on the
             holds and is reconciled by `fulfilOfferPayment`. */
          amount: offer.totalMinor,
          currency: stripeCurrency(offer.currency),
          automatic_payment_methods: { enabled: true },
          description: `${offer.sessionsCount} lessons with ${row.teacherName}`,
          /* Read back for reconciliation only. Fulfilment identifies the plan
             by our own reference and `booking_holds.offer_id`, never by
             anything Stripe echoes. */
          metadata: {
            reference,
            offer_id: offer.id,
            gig_id: bookable.gig.id,
            teacher_profile_id: row.teacherProfileId,
            student_id: input.user.id,
            region: lead.region,
            sessions: String(offer.sessionsCount),
          },
        },
        /* A double click, or a retry after a timeout, must not mint two
           PaymentIntents for one reserved plan. */
        { idempotencyKey: `offer-${reference}` },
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
         is hashed is the exact string that must be posted. */
      const major = fromMinor(offer.totalMinor);
      const { firstName, lastName } = splitName(input.user.name ?? "");

      await attachProviderRef(reference, reference);

      payherePayload = {
        sandbox: isSandbox(),
        merchantId: effective.merchantId,
        orderId: reference,
        amount: formatAmount(major),
        currency: offer.currency,
        hash: checkoutHash({ orderId: reference, amount: major, currency: offer.currency }),
        notifyUrl: `${siteUrl()}/api/payhere/notify`,
        returnUrl,
        cancelUrl,
        items: `${offer.sessionsCount} lessons with ${row.teacherName}`,
        firstName,
        lastName,
        email: input.user.email,
        /* No phone or postal address is collected anywhere on this platform,
           so these carry the same placeholders single-lesson checkout uses
           rather than inventing contact details about a child. */
        phone: "",
        address: "-",
        city: "Colombo",
        country: "Sri Lanka",
      };
    } else {
      simulatedPayload = {
        reason:
          effective.provider === "manual"
            ? "This plan is free at the price your teacher set, so there is nothing to pay. Confirming books every session straight away."
            : simulatedReason(lead.region),
        confirmUrl: `/api/checkout/${reference}/simulate`,
      };
    }
  } catch (error) {
    console.error(`[offer-checkout] ${effective.provider} intent failed for ${reference}:`, error);
    /* The holds are deliberately not released. A throw can arrive after the
       provider created the intent (a timeout on the response rather than on
       the request), and freeing the slots would let somebody else book times
       this student can still pay for. */
    return refuse(
      "provider_unavailable",
      "We could not start the payment just now. Your times are held for a few more minutes, so please try again.",
      503,
    );
  }

  return {
    ok: true,
    intent: {
      offerId: offer.id,
      reference,
      provider: effective.provider,
      region: lead.region,
      currency: offer.currency,
      totalMinor: offer.totalMinor,
      totalLabel: formatMinor(offer.totalMinor, offer.currency),
      sessionsCount: offer.sessionsCount,
      sessions,
      timezone,
      expiresAt: expiresAt.toISOString(),
      teacher: {
        slug: row.teacherSlug,
        displayName: row.teacherName,
        timezone: row.teacherTimezone,
      },
      gig: {
        id: bookable.gig.id,
        title: bookable.gig.title,
        subject: bookable.gig.subject,
        durationMinutes: bookable.gig.durationMinutes,
      },
      ...(stripePayload ? { stripe: stripePayload } : {}),
      ...(payherePayload ? { payhere: payherePayload } : {}),
      ...(simulatedPayload ? { simulated: simulatedPayload } : {}),
    },
  };
}
