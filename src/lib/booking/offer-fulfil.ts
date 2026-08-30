import "server-only";

import { after } from "next/server";
import { asc, eq } from "drizzle-orm";

import type { BookingNotification } from "@/lib/booking/api-types";
import {
  fulfilPayment,
  type FulfilInput,
  type FulfilRejection,
} from "@/lib/booking/fulfil";
import { audit } from "@/lib/audit";
import { markOfferAccepted } from "@/lib/chat/offers";
import { notifyOfferEvent } from "@/lib/chat/notifications";
import { getDb, requireDb } from "@/lib/db";
import { bookingHolds, conversations, offers } from "@/lib/db/schema";

/**
 * One payment, several lessons: accepting a custom offer.
 *
 * ── `fulfilPayment` is NOT changed, and that is the whole point ───────────────
 *
 * `src/lib/booking/fulfil.ts` remains the only code in the repo that creates a
 * booking, a lesson session, a ledger entry or a payment, and one call to it
 * still means exactly one of each. What lives here is an ORCHESTRATOR that calls
 * it once per session of an accepted plan. That is not the fifth writer S4
 * forbade; it is the fourth, third and second callers doing the same thing N
 * times. Every guarantee S4 built survives untouched: the payments insert is
 * still the first statement of each transaction, the amount is still checked
 * against a hold frozen on the student's own request, and S5's post-commit room
 * hook still runs for every session, so every lesson gets its Whereby room.
 *
 * The alternative was teaching `fulfilPayment` to loop. It was rejected on
 * sight: that function's correctness argument is "one payment row, one booking,
 * one transaction, and the unique index is the idempotency", and a loop inside
 * it would have to redefine what a partial failure means for all four of its
 * callers, including the three that will never have more than one session.
 *
 * ── The idempotency problem, and the derived provider payment id ─────────────
 *
 * `payments` is unique on (provider, provider_payment_id) and that index IS the
 * replay guard. Calling `fulfilPayment` five times with the SAME raw provider id
 * would insert once and return `already_fulfilled` for calls two to five, so one
 * replayed webhook would silently create exactly ONE booking out of five and
 * report success. That is the worst available failure: a student charged for a
 * plan and given a fifth of it, with nothing anywhere saying so.
 *
 * So each session gets its own derived id, `${providerPaymentId}:${reference}`.
 * It is DETERMINISTIC on purpose. A replayed webhook recomputes exactly the same
 * N ids, conflicts on all N, and comes back `already_fulfilled` N times, which
 * is the correct answer. A random suffix would have made every replay write a
 * second set of bookings.
 *
 * The consequence, and it is worth knowing before reconciling a statement: ONE
 * real charge now produces N `payments` rows whose amounts sum to it. The refund
 * queue (`payments where status = 'paid' and booking_id is null`) still works
 * unchanged, because it asks about bookings and not about charges. Matching a
 * Stripe charge back to this platform means matching a `providerPaymentId`
 * PREFIX; `payments.order_id` holds the per-session reference either way.
 *
 * ── Partial failure is reported, never hidden ────────────────────────────────
 *
 * If session three of five lost its slot between the accept and the payment,
 * sessions one, two, four and five become real bookings and session three
 * becomes a `payments` row with no booking, which is precisely the refund queue
 * S4 built. Refusing the whole plan instead would mean deleting four lessons the
 * student has paid for and wants; silently dropping it would mean a surprise in
 * six weeks. It is logged loudly, named in the audit row, and returned to the
 * caller.
 */

export type OfferFulfilResult = {
  offerId: string;
  /** Bookings written by this call. */
  created: number;
  /** Sessions a previous delivery had already written. */
  alreadyFulfilled: number;
  /** Sessions that could not be booked. Each is a refund somebody owes. */
  rejected: { reference: string; reason: FulfilRejection }[];
  /**
   * Sessions of the plan whose hold no longer exists at all.
   *
   * A lapsed hold that somebody else took over is REWRITTEN in place, so its
   * reference and its share are gone and there is nothing left to call
   * `fulfilPayment` with. The money for it was captured, so this number is a
   * refund somebody owes that will NOT appear in the usual refund queue: that
   * query asks for a `payments` row with no booking, and a session with no hold
   * never gets one. It is logged loudly and named in the audit row instead.
   */
  missing: number;
  /** One per created booking. Hand each to sendBookingNotifications in after(). */
  notifications: BookingNotification[];
};

/** One session of a plan, as fulfilment reads it. */
type OfferHold = {
  reference: string;
  amountMinor: number;
  startsAt: Date;
};

export type OfferHoldGroup = {
  offerId: string;
  /**
   * The plan's own total, from `offers.total_minor`.
   *
   * This is the figure the provider intent was created for, so it is the figure
   * a capture is checked against. It deliberately is NOT the sum of the surviving
   * holds: a sibling whose slot lapsed and was taken over leaves the group
   * entirely, and summing what is left would turn a fully paid five-session plan
   * into an `amount_mismatch` and book nothing at all.
   */
  totalMinor: number;
  /** How many sessions the plan has, so a missing sibling can be counted. */
  sessionsCount: number;
  /** Chronological. The lead reference is first. */
  holds: OfferHold[];
};

/**
 * Is this reference one session of a custom plan, and if so what are the others?
 *
 * Called by all three payment handlers immediately before the `fulfilPayment`
 * they already had. The ordinary single-lesson path costs one indexed select on
 * `booking_holds.reference` and nothing else: the moment `offer_id` reads null
 * this returns null and the handler carries on exactly as it did in S4.
 *
 * The sibling read is by `offer_id`, never by anything the provider sent. A
 * provider echoes back one string and that string is checked against our own
 * unique reference column; the plan it belongs to is then a foreign key on our
 * own row. Nothing a payer controls chooses which bookings get created.
 */
export async function offerHoldsFor(reference: string): Promise<OfferHoldGroup | null> {
  const db = getDb();
  if (!db) return null;

  const [lead] = await db
    .select({ offerId: bookingHolds.offerId })
    .from(bookingHolds)
    .where(eq(bookingHolds.reference, reference))
    .limit(1);

  if (!lead?.offerId) return null;

  /* The plan itself, for the total a capture is checked against. Read from
     `offers` rather than summed from the holds, for the reason on
     `OfferHoldGroup.totalMinor`. */
  const [plan] = await db
    .select({ totalMinor: offers.totalMinor, sessionsCount: offers.sessionsCount })
    .from(offers)
    .where(eq(offers.id, lead.offerId))
    .limit(1);

  if (!plan) return null;

  const holds = await db
    .select({
      reference: bookingHolds.reference,
      amountMinor: bookingHolds.amountMinor,
      startsAt: bookingHolds.startsAt,
    })
    .from(bookingHolds)
    .where(eq(bookingHolds.offerId, lead.offerId))
    /* Chronological, which is also the order the shares were assigned in, so the
       first row is the lead UNLESS the first session's hold was taken over, in
       which case the lead is simply gone. Nothing downstream assumes otherwise:
       the reference the provider echoed is `input.reference`, and that is what
       gets used where it matters. */
    .orderBy(asc(bookingHolds.startsAt), asc(bookingHolds.reference));

  return holds.length > 0
    ? {
        offerId: lead.offerId,
        totalMinor: plan.totalMinor,
        sessionsCount: plan.sessionsCount,
        holds,
      }
    : null;
}

/** The offer's conversation, for the state change and the email. */
async function offerContext(
  offerId: string,
): Promise<{ conversationId: string; customRequestId: string | null } | null> {
  const db = getDb();
  if (!db) return null;

  const [row] = await db
    .select({
      conversationId: offers.conversationId,
      offerRequestId: offers.customRequestId,
      conversationRequestId: conversations.customRequestId,
    })
    .from(offers)
    .innerJoin(conversations, eq(conversations.id, offers.conversationId))
    .where(eq(offers.id, offerId))
    .limit(1);

  if (!row) return null;

  return {
    conversationId: row.conversationId,
    /* The offer's own link first. It is stamped when the plan is written and is
       the request this plan actually answers; the conversation's is the fallback
       for a row written before that column was filled in. */
    customRequestId: row.offerRequestId ?? row.conversationRequestId,
  };
}

export async function fulfilOfferPayment(input: FulfilInput): Promise<OfferFulfilResult> {
  const group = await offerHoldsFor(input.reference);

  /* Unreachable through the three handlers, which all branch on `offerHoldsFor`
     before calling this. Throwing rather than guessing: a payment for a plan
     whose holds have vanished mid-request is a 500 and a provider retry, which
     is the honest answer to "we do not know what this money bought". */
  if (!group) {
    throw new Error(`fulfilOfferPayment called for ${input.reference}, which is not part of a plan`);
  }

  const { offerId, holds, totalMinor, sessionsCount } = group;

  /*
   * The total check, FIRST and before a single booking is attempted.
   *
   * It compares the capture against `offers.total_minor`, the figure the provider
   * intent was actually created for, and NOT against the sum of the holds that
   * happen to still carry this offer id.
   *
   * That distinction is the whole fix. A hold is rewritten in place when its slot
   * lapses and another student takes it over, and the takeover writes
   * `offer_id = excluded.offer_id`, which is null for an ordinary checkout. So
   * one lapsed sibling silently leaves the group. Summing what remains would make
   * a five-session plan look like a four-session one, the fully paid capture
   * would fail the equality, and NOTHING would be booked: the student charged for
   * five lessons, given none, and the four sessions still legitimately theirs
   * thrown away. `claimHold` deliberately still honours a lapsed hold precisely
   * so a slow 3DS redirect does not lose a paid lesson, which makes this the
   * ordinary way a sibling goes missing rather than an exotic one.
   *
   * A capture that genuinely does not match the plan's own total is a different
   * thing and still refuses everything: one call to `fulfilPayment` with the
   * reference the PROVIDER echoed (never `holds[0]`, which may no longer be the
   * lead) and the captured amount. It rejects `amount_mismatch` because that
   * hold's own amount is a share, writes the `payments` row because money
   * genuinely moved, hands the hold back so the slot is not locked out forever,
   * and lands in the refund queue S4 already built.
   */
  if (totalMinor !== input.amountMinor) {
    console.error(
      `[offer-fulfil] ${offerId} was captured at ${input.amountMinor} ${input.currency} but the ` +
        `plan's own total is ${totalMinor}. No lessons have been created; the payment is ` +
        `recorded against ${input.reference} and needs refunding.`,
    );

    const mismatch = await fulfilPayment(input);

    return {
      offerId,
      created: 0,
      alreadyFulfilled: mismatch.status === "already_fulfilled" ? 1 : 0,
      rejected:
        mismatch.status === "rejected"
          ? [{ reference: input.reference, reason: mismatch.reason }]
          : [],
      missing: 0,
      notifications: [],
    };
  }

  /* Sessions whose hold was taken over between the accept and the payment. Their
     references and shares no longer exist, so there is nothing to fulfil and
     nothing to record; see `OfferFulfilResult.missing`. */
  const missing = Math.max(0, sessionsCount - holds.length);

  if (missing > 0) {
    console.error(
      `[offer-fulfil] ${missing} of plan ${offerId}'s ${sessionsCount} sessions no longer have a ` +
        `hold: somebody else took those times while the payment was in flight. The remaining ` +
        `${holds.length} are being booked, and ${missing} session(s) of ${input.amountMinor} ` +
        `${input.currency} captured under ${input.reference} need refunding by hand.`,
    );
  }

  const result: OfferFulfilResult = {
    offerId,
    created: 0,
    alreadyFulfilled: 0,
    rejected: [],
    missing,
    notifications: [],
  };

  /* One `fulfilPayment` per session, in the order the lessons run. Sequential
     rather than concurrent: each call opens its own transaction and takes a row
     lock on its hold, and running twelve of those in parallel against a ten
     connection pool buys nothing on a path that is already behind a webhook. */
  for (const hold of holds) {
    const outcome = await fulfilPayment({
      ...input,
      reference: hold.reference,
      /* This session's own frozen share, never the captured total. The sum was
         checked above; each booking is worth what its hold says it is. */
      amountMinor: hold.amountMinor,
      providerPaymentId: `${input.providerPaymentId}:${hold.reference}`,
    });

    if (outcome.status === "created") {
      result.created += 1;
      result.notifications.push(outcome.notify);
    } else if (outcome.status === "already_fulfilled") {
      result.alreadyFulfilled += 1;
    } else {
      result.rejected.push({ reference: hold.reference, reason: outcome.reason });
      console.error(
        `[offer-fulfil] session ${hold.reference} of plan ${offerId} was rejected ` +
          `(${outcome.reason}). The other sessions have been booked; this one is a ` +
          `payment with no lesson and needs refunding.`,
      );
    }
  }

  const context = await offerContext(offerId);

  /*
   * The offer becomes `accepted` only now, written by the code that saw the
   * money, exactly as S4 moved booking creation behind the webhook.
   *
   * Guarded on the row still being `sent`, so a replayed webhook that recomputed
   * the same N derived ids and got `already_fulfilled` N times also finds
   * nothing to change here and writes no second audit row.
   */
  let accepted = false;

  if (context && result.created > 0) {
    const db = requireDb();
    accepted = await db.transaction((tx) =>
      markOfferAccepted(tx, {
        offerId,
        conversationId: context.conversationId,
        customRequestId: context.customRequestId,
        at: input.paidAt,
      }),
    );
  }

  await audit({
    actorId: null,
    action: "offer.accepted",
    entityType: "offer",
    entityId: offerId,
    detail: {
      reference: input.reference,
      provider: input.provider,
      providerPaymentId: input.providerPaymentId,
      amountMinor: input.amountMinor,
      currency: input.currency,
      sessions: sessionsCount,
      holds: holds.length,
      created: result.created,
      alreadyFulfilled: result.alreadyFulfilled,
      rejected: result.rejected,
      /* Named on the row because it is a refund that will NOT show up in the
         usual `payments where booking_id is null` query. See the field's note. */
      missing: result.missing,
      stateChanged: accepted,
    },
    /* MANDATORY. A webhook has no request scope of ours, `audit()` defaults to
       reading `headers()`, and the throw that produces is swallowed by audit's
       own catch, so the default would silently cost the row. S5 learned this the
       hard way and every payment path in this repo now says it out loud. */
    request: "none",
  });

  /*
   * The one email that describes the PLAN rather than a lesson.
   *
   * S4's `sendBookingNotifications` fires once per booking, so the teacher
   * already gets N confirmations with N sets of lesson details. This is the
   * summary that says which plan was paid for, and it is throttled by the same
   * 30-minute claim as everything else in the thread, so it can only ever be one
   * more email. Sent only when the state actually changed, so a replay is silent.
   *
   * Deferred rather than awaited, for the reason every other email on this path
   * is deferred: a slow Resend must not hold up the 200 and earn a second
   * delivery of a webhook already handled. The try/catch is for a future caller
   * with no request scope, where `after()` throws; the work then runs detached
   * rather than taking the fulfilment down over a courtesy email.
   */
  if (accepted && context) {
    const conversationId = context.conversationId;
    try {
      after(async () => {
        try {
          await notifyOfferEvent({ conversationId, offerId, kind: "accepted" });
        } catch (error) {
          console.error(`[offer-fulfil] the accepted notification failed for ${offerId}:`, error);
        }
      });
    } catch {
      void notifyOfferEvent({ conversationId, offerId, kind: "accepted" }).catch(() => undefined);
    }
  }

  return result;
}
