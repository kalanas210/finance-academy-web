import "server-only";

import { and, eq, ne, sql } from "drizzle-orm";

import type { BookingNotification, CheckoutProvider } from "@/lib/booking/api-types";
import {
  attachHoldBooking,
  claimHold,
  holdByReferenceIn,
  unclaimHold,
} from "@/lib/booking/holds";
import { isBookingReference } from "@/lib/booking/reference";
import { audit } from "@/lib/audit";
import { requireDb, type DbOrTx } from "@/lib/db";
import {
  bookings,
  gigs,
  ledgerEntries,
  lessonSessions,
  payments,
  teacherProfiles,
  user,
  type BookingHold,
} from "@/lib/db/schema";
import { siteUrl } from "@/lib/email";
import { ensureLessonRoom, lessonUrl } from "@/lib/lessons/room";
import { splitCommission } from "@/lib/money";
import type { Currency } from "@/lib/regions";

/**
 * The single write path for a paid booking.
 *
 * The Stripe webhook, the PayHere notify handler, the simulated confirm and the
 * free-booking confirm all call `fulfilPayment` and nothing else in the
 * codebase creates a `bookings`, `lesson_sessions`, `ledger_entries` or
 * `payments` row. That is the fix for the lost-booking bug the rebuild
 * inherited: the retired flow created the booking from the browser's success
 * callback, so an ad blocker, a closed tab or a flaky connection between the
 * card form and our server turned a real charge into no lesson at all.
 *
 * Two failure modes are being designed against here and they pull in opposite
 * directions. Charging a student without producing a booking is theft. Producing
 * two bookings from one payment gives a teacher a double booking and a refund
 * to argue about. The resolution is to do everything in one transaction whose
 * FIRST statement is the payments insert, so the unique index on
 * (provider, provider_payment_id) does the idempotency work: a concurrent
 * second delivery of the same webhook blocks on the uncommitted row until this
 * transaction commits, then comes back with zero rows and reads that as "a
 * previous delivery already did all of this".
 *
 * Three outcomes, and the caller answers a different HTTP status to none of
 * them:
 *
 *   created            everything was written. 200.
 *   already_fulfilled  a previous delivery wrote it. 200.
 *   rejected           terminal. 200, with an audit row and a loud log, because
 *                      no amount of retrying makes a taken slot free or a
 *                      mismatched amount match.
 *
 * A THROW is the fourth outcome and is deliberately not caught: the transaction
 * rolls back, Next answers 500, and the provider retries, which is exactly what
 * should happen when the database blinks. Swallowing it here would turn a
 * transient failure into a permanently lost booking, which is the bug this
 * module exists to kill.
 *
 * One thing happens OUTSIDE the transaction, at the very bottom: the Whereby
 * room. It is network IO, so it must not hold a database lock, and the row it
 * belongs to can still be deleted inside the transaction. It is therefore
 * acquired after COMMIT, its failure is logged rather than thrown, and the
 * lesson page heals a room that never arrived. See `src/lib/lessons/room.ts`.
 *
 * What this function never does: send an email (the caller schedules that with
 * `after()`, so a slow mailer cannot hold up the 200 and make the provider
 * retry a webhook we already handled), call any revalidate helper, read the
 * session, or read the region. A webhook carries no session cookie and no
 * `ll_region` cookie; its identity comes from the signature and its student
 * comes from the hold row, whose region and price were frozen on the student's
 * own request.
 */

export type FulfilInput = {
  provider: CheckoutProvider;
  /**
   * The provider's own id. NEVER null and never empty: the unique index treats
   * NULL as distinct, so a null would silently defeat idempotency and let a
   * replayed webhook write a second booking.
   * Stripe: the PaymentIntent id. PayHere: payment_id.
   * Simulated: `SIM-<reference>`. Free: `FREE-<reference>`.
   */
  providerPaymentId: string;
  /** Our LL- reference, which is also booking_holds.reference and the order id. */
  reference: string;
  /** What the provider says was captured, in minor units. Checked against the hold. */
  amountMinor: number;
  currency: Currency;
  paidAt: Date;
  /** The verified webhook or notify body, stored on payments.raw_payload. */
  rawPayload: unknown;
};

export type FulfilRejection =
  | "unknown_reference"
  | "slot_taken"
  | "amount_mismatch"
  | "currency_mismatch"
  | "gig_missing"
  | "student_missing"
  | "occurrence_full";

export type FulfilResult =
  | {
      status: "created";
      reference: string;
      bookingId: string;
      lessonSessionId: string;
      paymentId: string;
      /** Hand to sendBookingNotifications inside after(), never before the 200. */
      notify: BookingNotification;
    }
  | {
      status: "already_fulfilled";
      reference: string;
      bookingId: string | null;
      paymentId: string;
    }
  | {
      status: "rejected";
      reference: string;
      reason: FulfilRejection;
      /** The payment row is still written when the money really moved. */
      paymentId: string | null;
    };

/**
 * How long after a lesson starts a payout batch may pick its ledger row up.
 *
 * The dispute window. A refund asked for the morning after a lesson should not
 * have to be clawed back out of a payment already made to a teacher.
 *
 * Exported (S11): `src/lib/ledger/order-session-ledger.ts` imports this
 * rather than redefining 24 hours a second time, for an order-session-sourced
 * ledger row's own `availableAt`. Nothing else about this file changed.
 */
export const DISPUTE_WINDOW_MS = 24 * 60 * 60 * 1000;

/**
 * The marker a payout batch has to read.
 *
 * A simulated or free booking writes a genuine ledger row with a genuine gross,
 * commission and net, because it goes through this same function on purpose:
 * a demo that writes different rows from production is a demo of something
 * else. The consequence is that S7's weekly batch would happily pay a teacher
 * for money that never moved, so it MUST exclude rows whose payment provider is
 * `simulated` or `manual`. This note is the human-readable half of that;
 * `payments.provider` is the half a query should actually filter on.
 */
function ledgerNote(provider: CheckoutProvider): string | null {
  if (provider === "simulated") return "SIMULATED";
  if (provider === "manual") return "FREE";
  return null;
}

/** Everything the confirmation emails need that is not on the hold. */
type BookingContext = {
  gigTitle: string;
  subject: string;
  teacherName: string;
  teacherTimezone: string;
  teacherEmail: string;
};

async function bookingContext(tx: DbOrTx, hold: BookingHold): Promise<BookingContext | null> {
  const [row] = await tx
    .select({
      gigTitle: gigs.title,
      subject: gigs.subject,
      teacherName: teacherProfiles.displayName,
      teacherTimezone: teacherProfiles.timezone,
      teacherEmail: user.email,
    })
    .from(gigs)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, gigs.teacherProfileId))
    .innerJoin(user, eq(user.id, teacherProfiles.userId))
    .where(eq(gigs.id, hold.gigId))
    .limit(1);

  return row ?? null;
}

/**
 * Stamps who paid and from which region onto the payment row.
 *
 * Not known at insert time: the insert runs before the hold is read, because
 * being first is what makes the unique index the idempotency mechanism. It is
 * written on the rejection paths too, since a payment with no booking is a
 * refund somebody has to make and the first question they will ask is who to
 * refund.
 */
async function stampPayer(
  tx: DbOrTx,
  paymentId: string,
  hold: Pick<BookingHold, "studentId" | "region">,
): Promise<void> {
  await tx
    .update(payments)
    .set({ userId: hold.studentId, region: hold.region })
    .where(eq(payments.id, paymentId));
}

export async function fulfilPayment(input: FulfilInput): Promise<FulfilResult> {
  /* A blank provider id cannot be made idempotent, and every one of the four
     call sites builds it from a value it already has, so an empty one is our
     bug and not the provider's. Throwing makes it a 500 and a retry rather than
     a silently duplicated booking. */
  if (!input.providerPaymentId) {
    throw new Error(
      `fulfilPayment called with an empty providerPaymentId for ${input.reference}`,
    );
  }

  /* Not caught anywhere below: a database failure must reach the provider as a
     500 so it retries. */
  const db = requireDb();

  const result: FulfilResult = await db.transaction(async (tx) => {
    /*
     * Statement one, before anything else is read or written.
     *
     * Ordering is the whole idempotency design. Postgres blocks a concurrent
     * insert of the same (provider, provider_payment_id) on the uncommitted
     * row, so the second delivery of a duplicated webhook waits here and then
     * gets zero rows back, rather than racing ahead and creating a second
     * booking while this one is still half written.
     */
    const [inserted] = await tx
      .insert(payments)
      .values({
        provider: input.provider,
        status: "paid",
        orderId: input.reference,
        providerPaymentId: input.providerPaymentId,
        amountMinor: input.amountMinor,
        currency: input.currency,
        paidAt: input.paidAt,
        rawPayload: input.rawPayload ?? null,
      })
      .onConflictDoNothing({ target: [payments.provider, payments.providerPaymentId] })
      .returning({ id: payments.id, bookingId: payments.bookingId });

    if (!inserted) {
      const [existing] = await tx
        .select({ id: payments.id, bookingId: payments.bookingId })
        .from(payments)
        .where(
          and(
            eq(payments.provider, input.provider),
            eq(payments.providerPaymentId, input.providerPaymentId),
          ),
        )
        .limit(1);

      /* The conflict means a committed row exists, so this cannot miss. If it
         somehow does, a 500 and a retry is the only honest answer: we do not
         know whether the work was done. */
      if (!existing) {
        throw new Error(
          `payments conflicted on ${input.provider}/${input.providerPaymentId} but no row was found`,
        );
      }

      return {
        status: "already_fulfilled",
        reference: input.reference,
        bookingId: existing.bookingId,
        paymentId: existing.id,
      };
    }

    const paymentId = inserted.id;

    const reject = (reason: FulfilRejection): FulfilResult => {
      /* Loud, and naming the reference, because this is a real charge with no
         lesson behind it. The refund queue is one query: payments where status
         is 'paid' and booking_id is null. */
      console.error(
        `[fulfil] REJECTED ${reason} for ${input.reference} (${input.provider} ${input.providerPaymentId}). ` +
          `A payment exists with no booking; it needs refunding.`,
      );
      return { status: "rejected", reference: input.reference, reason, paymentId };
    };

    /* A reference we could never have minted. The payment row above is still
       committed, because whatever else is true, money moved. */
    if (!isBookingReference(input.reference)) {
      return reject("unknown_reference");
    }

    /*
     * Statement two: claim the slot.
     *
     * `status = 'pending'` with nothing said about expiry, so a hold that
     * lapsed while the student was on a card form still belongs to them.
     * Expiry frees a slot for other people to take; it does not cancel a
     * payment already in flight.
     */
    const hold = await claimHold(tx, input.reference);

    if (!hold) {
      const stale = await holdByReferenceIn(tx, input.reference);

      /* Whoever this money belongs to, the payment row should say so. Nothing
         below writes a booking, and a payment with no booking is a refund
         somebody has to make. */
      if (stale) await stampPayer(tx, paymentId, stale);

      /*
       * The booking is the authoritative answer, ahead of the hold's own
       * status: if a lesson exists for this reference, an earlier delivery
       * already did the work and writing a second one would be exactly the
       * double booking this module exists to prevent.
       */
      const [booked] = await tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(eq(bookings.reference, input.reference))
        .limit(1);

      if (booked) {
        return {
          status: "already_fulfilled",
          reference: input.reference,
          bookingId: booked.id,
          paymentId,
        };
      }

      /* Consumed with no booking behind it is a state nothing should be able to
         produce, but claiming to have created a lesson would be worse than
         saying "somebody already took this and there is no booking id to give
         you". */
      if (stale?.status === "consumed") {
        return {
          status: "already_fulfilled",
          reference: input.reference,
          bookingId: stale.bookingId,
          paymentId,
        };
      }

      /* Nothing pending, nothing consumed, no booking. Either another student
         took the slot over after this hold expired, or the hold was released by
         a cancellation. Either way the instant is not this student's any more
         and no retry will make it theirs. */
      return reject("slot_taken");
    }

    await stampPayer(tx, paymentId, hold);

    /*
     * Statement three: check the money against the HOLD, never against the
     * provider's message.
     *
     * The hold was written on the student's own request, from the teacher's
     * price for the region we resolved then. The webhook body is the only other
     * source and it is the one we did not author, so it is the one being
     * checked. A mismatch means the charge is not the charge we asked for, and
     * a booking must not be written for it.
     *
     * The hold is handed back on every refusal below. Leaving it consumed with
     * no booking behind it would take that instant out of the teacher's
     * calendar permanently, for a lesson that never happened.
     */
    if (input.amountMinor !== hold.amountMinor) {
      await unclaimHold(tx, input.reference);
      return reject("amount_mismatch");
    }

    if (input.currency !== hold.currency) {
      await unclaimHold(tx, input.reference);
      return reject("currency_mismatch");
    }

    const context = await bookingContext(tx, hold);
    if (!context) {
      await unclaimHold(tx, input.reference);
      return reject("gig_missing");
    }

    const [student] = await tx
      .select({ name: user.name, email: user.email })
      .from(user)
      .where(eq(user.id, hold.studentId))
      .limit(1);

    if (!student) {
      await unclaimHold(tx, input.reference);
      return reject("student_missing");
    }

    /*
     * The lesson.
     *
     * No room url, no host url, no Whereby id, on purpose and NOT because
     * nobody has got round to it. Creating a Whereby room is a network call,
     * and a network call inside a transaction holds a database lock open for as
     * long as somebody else's server feels like taking. Worse, the
     * already-booked branch below deletes this very row, and a room created
     * here would then be a real meeting at Whereby that no lesson points at.
     *
     * The room is acquired after COMMIT, by the hook at the bottom of this
     * function, and healed on the lesson page if that hook never ran. See
     * `src/lib/lessons/room.ts`.
     */
    let sessionId: string;

    if (hold.lessonSessionId) {
      /* A group seat. The occurrence's row already exists (the teacher created
         it when they scheduled it, see src/lib/booking/groups.ts), so it is
         locked and reused rather than inserted fresh. `.for("update")` is what
         makes the seat count below correct under concurrent purchases: two
         webhook deliveries for two different seats of the same occurrence
         serialise on this SELECT, so the second one always counts a total that
         already includes the first. */
      const [occurrence] = await tx
        .select({
          id: lessonSessions.id,
          gigId: lessonSessions.gigId,
          status: lessonSessions.status,
        })
        .from(lessonSessions)
        .where(eq(lessonSessions.id, hold.lessonSessionId))
        .for("update");

      if (!occurrence || occurrence.status === "cancelled") {
        await unclaimHold(tx, input.reference);
        return reject("gig_missing");
      }

      const [gigRow] = await tx
        .select({ seatCapacity: gigs.seatCapacity })
        .from(gigs)
        .where(eq(gigs.id, occurrence.gigId ?? hold.gigId))
        .limit(1);
      const capacity = gigRow?.seatCapacity ?? 0;

      const [{ n: takenSeats }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(bookings)
        .where(and(eq(bookings.lessonSessionId, occurrence.id), ne(bookings.status, "cancelled")));

      if (takenSeats >= capacity) {
        await unclaimHold(tx, input.reference);
        return reject("occurrence_full");
      }

      sessionId = occurrence.id;
    } else {
      const [session] = await tx
        .insert(lessonSessions)
        .values({
          teacherProfileId: hold.teacherProfileId,
          gigId: hold.gigId,
          status: "scheduled",
          startsAt: hold.startsAt,
          endsAt: hold.endsAt,
        })
        .returning({ id: lessonSessions.id });
      sessionId = session.id;
    }

    /* Money copied from the hold, never recomputed from a gig row that may have
       been edited since, and never taken from the provider's message. */
    const { grossMinor, commissionMinor, netMinor } = splitCommission(hold.amountMinor);

    const [booking] = await tx
      .insert(bookings)
      .values({
        reference: hold.reference,
        studentId: hold.studentId,
        gigId: hold.gigId,
        teacherProfileId: hold.teacherProfileId,
        lessonSessionId: sessionId,
        status: "confirmed",
        startsAt: hold.startsAt,
        endsAt: hold.endsAt,
        timezone: hold.timezone,
        region: hold.region,
        currency: hold.currency,
        amountMinor: grossMinor,
        commissionMinor,
        seatCount: 1,
      })
      /* The second, weaker idempotency guard, behind the payments index:
         `bookings.reference` is unique, so even one order paid twice under two
         different provider ids cannot become two lessons. */
      .onConflictDoNothing({ target: bookings.reference })
      .returning();

    if (!booking) {
      /* The reference already has a booking, so an earlier delivery already did
         this work. A one-to-one session written moments ago belongs to nothing
         and is removed rather than left as an orphan on the teacher's schedule.
         A GROUP SEAT's session is different and must survive: `sessionId` there
         is a pre-existing occurrence that other students' bookings already
         depend on. Deleting it here on a replayed webhook for one seat would
         delete the Whereby room and the session out from under every other
         seat on that occurrence. */
      if (!hold.lessonSessionId) {
        await tx.delete(lessonSessions).where(eq(lessonSessions.id, sessionId));
      }

      const [existingBooking] = await tx
        .select({ id: bookings.id })
        .from(bookings)
        .where(eq(bookings.reference, hold.reference))
        .limit(1);

      /* The hold was claimed by this transaction, so it is this transaction's
         job to point it at the lesson that already exists. */
      if (existingBooking) await attachHoldBooking(tx, hold.reference, existingBooking.id);

      return {
        status: "already_fulfilled",
        reference: input.reference,
        bookingId: existingBooking?.id ?? null,
        paymentId,
      };
    }

    /*
     * The ledger.
     *
     * `gross - commission = net` and nothing in the database enforces it, so
     * net comes from `splitCommission`, which subtracts rather than rounding a
     * second time. Two independent roundings disagree with the gross on every
     * amount whose twenty percent lands on a half cent.
     */
    await tx.insert(ledgerEntries).values({
      bookingId: booking.id,
      paymentId,
      teacherProfileId: hold.teacherProfileId,
      type: "booking",
      grossMinor,
      commissionMinor,
      netMinor,
      currency: hold.currency,
      availableAt: new Date(hold.startsAt.getTime() + DISPUTE_WINDOW_MS),
      note: ledgerNote(input.provider),
    });

    /* Back-references last, so every row they point at exists. */
    await tx.update(payments).set({ bookingId: booking.id }).where(eq(payments.id, paymentId));
    await attachHoldBooking(tx, hold.reference, booking.id);

    /* Written inside the transaction on purpose: an audit row about a booking
       that rolled back would be a lie. */
    await audit({
      actorId: hold.studentId,
      action: "booking.created",
      entityType: "booking",
      entityId: booking.id,
      detail: {
        reference: booking.reference,
        provider: input.provider,
        providerPaymentId: input.providerPaymentId,
        amountMinor: grossMinor,
        currency: hold.currency,
        region: hold.region,
        startsAt: hold.startsAt.toISOString(),
      },
      /* The headers on this request belong to Stripe or PayHere, not to the
         student, and recording them as somebody's ip address would be worse
         than recording nothing. */
      request: "none",
      db: tx,
    });

    const notify: BookingNotification = {
      reference: booking.reference,
      bookingId: booking.id,
      lessonSessionId: sessionId,
      studentName: student.name,
      studentEmail: student.email,
      teacherName: context.teacherName,
      teacherEmail: context.teacherEmail,
      gigTitle: context.gigTitle,
      subject: context.subject,
      startsAt: hold.startsAt.toISOString(),
      endsAt: hold.endsAt.toISOString(),
      durationMinutes: hold.durationMinutes,
      studentTimezone: hold.timezone,
      teacherTimezone: context.teacherTimezone,
      region: hold.region,
      currency: hold.currency,
      amountMinor: grossMinor,
      provider: input.provider,
      manageUrl: `${siteUrl()}/account/bookings/${booking.reference}`,
      /* Safe to build before the room exists: the url addresses OUR page, and
         that page acquires the room itself the first time anybody opens it. A
         receipt that had to wait for Whereby would be a receipt that never
         arrives when Whereby is down. */
      lessonUrl: lessonUrl(sessionId),
      icsSequence: booking.icsSequence,
    };

    return {
      status: "created",
      reference: booking.reference,
      bookingId: booking.id,
      lessonSessionId: sessionId,
      paymentId,
      notify,
    };
  });

  /*
   * COMMIT has happened. Only now is it safe to talk to Whereby.
   *
   * Three things make this the right place and this the right shape:
   *
   *  - It is ONE hook, not three. Stripe, PayHere and the simulated confirm all
   *    come through this function, and a room created in each caller's own
   *    `after()` would be the same code written three times, drifting.
   *  - Only `created` reaches it. `already_fulfilled` deliberately carries no
   *    `lessonSessionId`, so a replayed webhook cannot provision a second room
   *    for a lesson that already has one. That is also why the lazy heal on the
   *    lesson page is load bearing rather than a nicety: a replay is the one
   *    path that can never get here.
   *  - It is awaited rather than deferred, so the confirmation page and the
   *    receipt that follow are describing a lesson whose room already exists.
   *    The cost is bounded: `createRoom` carries its own 10 second timeout, and
   *    with no WHEREBY_API_KEY it answers instantly with a simulated room.
   *
   * `ensureLessonRoom` is documented never to throw and it audits its own
   * failures, so the catch is a second lock on the same door rather than error
   * handling. Swallowing is the only correct behaviour here: the money is taken
   * and the booking is committed, so throwing would roll nothing back and would
   * only turn a good booking into a 500 and a provider retry of work already
   * done.
   */
  if (result.status === "created") {
    try {
      await ensureLessonRoom(result.lessonSessionId);
    } catch (error) {
      console.error(`[fulfil] room provisioning failed for ${result.reference}:`, error);
    }
  }

  return result;
}

/**
 * Records money actually returned.
 *
 * Called by the Stripe `charge.refunded` webhook, and by an admin for PayHere,
 * which has no refund API at all. Sets `payments.refunded_minor`, `refunded_at`
 * and `status`, and writes NO ledger row: the compensating ledger entry is
 * written at cancellation time, because that is when the platform decided what
 * it owed. The two are separate on purpose. `ledger_entries` says what the
 * teacher earned, `payments.refunded_minor` says what the student actually got
 * back, and the gap between them is the queue of refunds a human still owes.
 *
 * `refundedMinor` is the provider's CUMULATIVE refunded total for the charge,
 * not the size of this one refund, which is what Stripe sends and what makes a
 * replayed event harmless.
 */
export async function recordRefund(input: {
  provider: CheckoutProvider;
  providerPaymentId: string;
  refundedMinor: number;
  refundedAt: Date;
  rawPayload: unknown;
}): Promise<{ ok: boolean; paymentId: string | null }> {
  const db = requireDb();

  const [payment] = await db
    .select({ id: payments.id, amountMinor: payments.amountMinor })
    .from(payments)
    .where(
      and(
        eq(payments.provider, input.provider),
        eq(payments.providerPaymentId, input.providerPaymentId),
      ),
    )
    .limit(1);

  if (!payment) return { ok: false, paymentId: null };

  /* Clamped, because `refunded_minor` is an int4 column and a provider total
     larger than what we charged means we have misread the message rather than
     that we owe more than we took. */
  const refundedMinor = Math.max(0, Math.min(input.refundedMinor, payment.amountMinor));

  await db
    .update(payments)
    .set({
      refundedMinor,
      refundedAt: input.refundedAt,
      status: refundedMinor >= payment.amountMinor ? "refunded" : "partially_refunded",
    })
    /* `raw_payload` deliberately keeps the ORIGINAL charge body. Overwriting it
       with the refund body would destroy the only record of what was taken in
       the first place; the refund body goes on the audit row instead. */
    .where(eq(payments.id, payment.id));

  await audit({
    actorId: null,
    action: "payment.refunded",
    entityType: "payment",
    entityId: payment.id,
    detail: {
      provider: input.provider,
      providerPaymentId: input.providerPaymentId,
      refundedMinor,
      chargedMinor: payment.amountMinor,
      refundedAt: input.refundedAt.toISOString(),
      payload: input.rawPayload,
    },
    request: "none",
  });

  return { ok: true, paymentId: payment.id };
}
