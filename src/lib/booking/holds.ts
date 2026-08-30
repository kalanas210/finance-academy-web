import "server-only";

import { and, eq, gt, lt, or, sql } from "drizzle-orm";

import type { CheckoutProvider } from "@/lib/booking/api-types";
import { bookingReference } from "@/lib/booking/reference";
import type { BusyInterval } from "@/lib/booking/slots";
import { getDb, requireDb, type DbOrTx } from "@/lib/db";
import { bookingHolds, type BookingHold } from "@/lib/db/schema";
import type { Currency, RegionId } from "@/lib/regions";

/**
 * Slot occupancy: every read and every write of `booking_holds`.
 *
 * Nothing outside this module inserts, claims or releases a hold, and nothing
 * outside it decides whether a teacher is free at an instant. That matters
 * more here than in most modules, because the guarantee this table gives is a
 * database guarantee and not a code one: a unique index on
 * (teacher_profile_id, starts_at) is what makes two students paying for the
 * same time impossible rather than merely unlikely. Spread these writes around
 * and somebody eventually writes a check followed by an insert, which has a
 * race window between the two statements and looks perfectly correct in review.
 *
 * Before this table existed nothing reserved anything: two students could each
 * open a card form on the same 5pm Tuesday and both be told yes.
 */

/** How long a student has to pay before the slot is let go. */
export const HOLD_TTL_MINUTES = 15;

/**
 * Live CHECKOUTS one student may have at once.
 *
 * Not a security control, a courtesy one: without it a signed-in account can
 * walk a teacher's whole calendar taking holds and empty it fifteen minutes at
 * a time. Three is enough for a student comparing a couple of times in
 * separate tabs.
 *
 * It counts checkouts rather than rows, and that distinction arrived with S6.
 * An accepted custom offer of five sessions is five holds taken in one loop, so
 * a row count would refuse the fourth session of a plan the teacher wrote and
 * the student agreed to, reporting "too many holds" for a single deliberate
 * act. One accepted offer is one act of reserving a calendar, however many
 * sessions it carries, so the holds of one offer count once. The real guard on
 * a teacher proposing five hundred sessions is `MAX_OFFER_SESSIONS` in
 * `src/lib/chat/offers.ts`, which is twelve, and it belongs there: it is a
 * question about what a plan may contain, not about how many checkouts a
 * student may leave open.
 */
export const MAX_LIVE_HOLDS_PER_STUDENT = 3;

/**
 * How many live rows the cap query reads before it stops counting.
 *
 * With offers, the number of rows behind three checkouts is no longer three: it
 * is up to three plans of twelve sessions. This is comfortably above that and
 * bounds the read regardless.
 */
const HOLD_SCAN_LIMIT = 64;

const MS_PER_MINUTE = 60_000;

export type TakeHoldInput = {
  gigId: string;
  teacherProfileId: string;
  studentId: string;
  startsAt: Date;
  endsAt: Date;
  durationMinutes: number;
  /** The student's IANA zone. */
  timezone: string;
  region: RegionId;
  currency: Currency;
  amountMinor: number;
  commissionMinor: number;
  provider: CheckoutProvider;
  note?: string | null;
  /**
   * Set only when this hold is one session of an accepted custom offer.
   *
   * It is what lets a payment handler get from the single reference a provider
   * echoes back to the other N-1 sessions of the same plan, and what lets the
   * churn cap below count one plan as one checkout.
   */
  offerId?: string | null;
  /** Defaults to HOLD_TTL_MINUTES. */
  ttlMinutes?: number;
  /**
   * S7 groups. Defaults to true (an ordinary exclusive slot hold, byte for
   * byte what every hold before S7 was). `false` takes a group SEAT hold
   * instead: it falls outside `booking_holds_slot_uidx` entirely, so any
   * number of students can hold seats of the same (teacher, instant) at once,
   * and it is `lessonSessionId` rather than the unique slot index that says
   * which occurrence it belongs to.
   */
  exclusive?: boolean;
  /**
   * Required when `exclusive` is false: the occurrence's existing
   * `lesson_sessions` id, created up front when the teacher scheduled it
   * (`src/lib/booking/groups.ts`). Never set when `exclusive` is true or
   * absent, exactly like `offerId` is null on an ordinary checkout.
   */
  lessonSessionId?: string;
};

export type TakeHoldResult =
  | { ok: true; hold: BookingHold; reused: boolean }
  | { ok: false; reason: "slot_taken" | "too_many_holds" };

/** postgres.js puts the SQLSTATE on the error object. 23505 is unique_violation. */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

/** A hold speaks for its instant while it is consumed, or pending and unexpired. */
const liveHold = or(
  eq(bookingHolds.status, "consumed"),
  and(eq(bookingHolds.status, "pending"), gt(bookingHolds.expiresAt, sql`now()`)),
);

/**
 * Reserve the slot, or fail.
 *
 * Two paths, in this order and for a reason.
 *
 * First, this student's own live pending hold on this exact slot for this exact
 * gig is reused: its expiry is pushed out and everything else about the row is
 * left alone. Re-entering checkout (a back button, a refresh, a second tab)
 * must not mint a second reference, because the first one may already have a
 * PaymentIntent behind it, and a student who pays against an abandoned
 * reference pays for a booking nobody will create. Reuse deliberately does not
 * touch the amount, the currency, the region or the provider: those were
 * frozen when the student was first quoted, and a teacher editing the price
 * mid-checkout must not change what an in-flight payment is checked against.
 *
 * Reuse is scoped to the same gig on purpose. The same instant held for a
 * different gig is a different lesson at a different price, so it falls through
 * to the upsert and is refused as taken, which it is: the teacher cannot teach
 * both at once.
 *
 * Reuse deliberately leaves `offerId` alone as well, for exactly the reason it
 * leaves the amount alone, and S6 depends on that rather than working round it.
 * A student who already has a single-lesson checkout open on one of a plan's
 * instants gets that row back carrying the gig price and no offer id. Rewriting
 * it here to the plan's share would silently repoint an in-flight PaymentIntent
 * at a different amount, so the student paying the FIRST checkout would then be
 * rejected for `amount_mismatch` after a real charge. So the row is returned
 * unchanged and `startOfferCheckout` refuses the accept on the spot, before any
 * money moves, with a sentence telling the student to finish or leave the other
 * checkout. Moving the fix into this branch would move the harm, not remove it.
 *
 * Second, the takeover upsert. One statement, so two students racing cannot
 * both win: the loser blocks on the winner's uncommitted row, then re-evaluates
 * the action predicate against the committed result and matches nothing. The
 * predicate only allows taking over a hold that is neither consumed nor still
 * live, so a paid slot is never stolen and a live checkout is never cut off.
 */
export async function takeHold(input: TakeHoldInput): Promise<TakeHoldResult> {
  const db = requireDb();
  const ttl = input.ttlMinutes ?? HOLD_TTL_MINUTES;
  const expiresAt = new Date(Date.now() + ttl * MS_PER_MINUTE);
  const note = input.note ?? null;

  const [existing] = await db
    .select()
    .from(bookingHolds)
    .where(
      and(
        eq(bookingHolds.teacherProfileId, input.teacherProfileId),
        eq(bookingHolds.startsAt, input.startsAt),
        eq(bookingHolds.studentId, input.studentId),
        eq(bookingHolds.gigId, input.gigId),
        eq(bookingHolds.status, "pending"),
        gt(bookingHolds.expiresAt, sql`now()`),
      ),
    )
    .limit(1);

  if (existing) {
    const [reused] = await db
      .update(bookingHolds)
      .set({ expiresAt, note })
      .where(eq(bookingHolds.id, existing.id))
      .returning();

    if (reused) return { ok: true, hold: reused, reused: true };
  }

  /*
   * The churn cap, checked after reuse so that finishing a checkout already in
   * flight is never the thing that gets refused.
   *
   * Rows are grouped into checkouts before they are counted: every hold of one
   * custom offer shares an `offerId` and counts once, and an ordinary
   * single-lesson hold is its own group keyed by its own id. The group this
   * call is about to join is then removed from the tally, so taking the fourth
   * session of a twelve-session plan is never refused by the three sessions
   * that preceded it. See `MAX_LIVE_HOLDS_PER_STUDENT` above for why counting
   * checkouts is the rule the constant always meant.
   */
  const live = await db
    .select({ id: bookingHolds.id, offerId: bookingHolds.offerId })
    .from(bookingHolds)
    .where(
      and(
        eq(bookingHolds.studentId, input.studentId),
        eq(bookingHolds.status, "pending"),
        gt(bookingHolds.expiresAt, sql`now()`),
      ),
    )
    .limit(HOLD_SCAN_LIMIT);

  const checkouts = new Set(live.map((row) => row.offerId ?? row.id));
  if (input.offerId) checkouts.delete(input.offerId);

  if (checkouts.size >= MAX_LIVE_HOLDS_PER_STUDENT) {
    return { ok: false, reason: "too_many_holds" };
  }

  /* Retried once, and only on a unique violation, which here can only be the
     reference index: eight random characters from a thirty character alphabet
     collide about as often as never, but "about as often as never" is not a
     reason to lose a booking when one more draw costs a millisecond. The slot
     index cannot raise here, since that conflict is what the upsert handles. */
  const isSeatHold = input.exclusive === false;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const [row] = isSeatHold
        ? /*
           * S7 groups. A seat hold is an INSERT that may legitimately sit
           * alongside other live rows on the same (teacher, instant): the
           * exclusivity index does not apply to it at all (`exclusive = false`
           * falls outside `booking_holds_slot_uidx`'s partial predicate), and
           * capacity is enforced elsewhere, inside `fulfilPayment`'s row-locked
           * count, not here. What this statement still has to stop is the SAME
           * student taking two live seats of the SAME occurrence, which is
           * exactly what `booking_holds_seat_uidx` on
           * (teacher_profile_id, starts_at, student_id) does, with a takeover
           * predicate identical in spirit to the exclusive branch below: a
           * seat hold that lapsed and was never turned into a booking can be
           * retaken by the same student re-entering checkout.
           */
          await db
            .insert(bookingHolds)
            .values({
              reference: bookingReference(),
              gigId: input.gigId,
              teacherProfileId: input.teacherProfileId,
              studentId: input.studentId,
              status: "pending",
              startsAt: input.startsAt,
              endsAt: input.endsAt,
              durationMinutes: input.durationMinutes,
              timezone: input.timezone,
              region: input.region,
              currency: input.currency,
              amountMinor: input.amountMinor,
              commissionMinor: input.commissionMinor,
              provider: input.provider,
              note,
              offerId: null,
              exclusive: false,
              lessonSessionId: input.lessonSessionId,
              expiresAt,
            })
            .onConflictDoUpdate({
              target: [
                bookingHolds.teacherProfileId,
                bookingHolds.startsAt,
                bookingHolds.studentId,
              ],
              /* Postgres requires a partial unique index's own WHERE clause to
                 be repeated as the inference predicate, or it will not use the
                 index to resolve the conflict at all. */
              targetWhere: sql`${bookingHolds.exclusive} = false`,
              set: {
                reference: sql`excluded.reference`,
                gigId: sql`excluded.gig_id`,
                endsAt: sql`excluded.ends_at`,
                durationMinutes: sql`excluded.duration_minutes`,
                timezone: sql`excluded.timezone`,
                region: sql`excluded.region`,
                currency: sql`excluded.currency`,
                amountMinor: sql`excluded.amount_minor`,
                commissionMinor: sql`excluded.commission_minor`,
                provider: sql`excluded.provider`,
                note: sql`excluded.note`,
                lessonSessionId: sql`excluded.lesson_session_id`,
                expiresAt: sql`excluded.expires_at`,
                providerRef: null,
                bookingId: null,
                status: "pending",
                consumedAt: null,
                updatedAt: sql`now()`,
              },
              setWhere: sql`${bookingHolds.status} <> 'consumed' and ${bookingHolds.expiresAt} <= now()`,
            })
            .returning()
        : await db
            .insert(bookingHolds)
            .values({
              reference: bookingReference(),
              gigId: input.gigId,
              teacherProfileId: input.teacherProfileId,
              studentId: input.studentId,
              status: "pending",
              startsAt: input.startsAt,
              endsAt: input.endsAt,
              durationMinutes: input.durationMinutes,
              timezone: input.timezone,
              region: input.region,
              currency: input.currency,
              amountMinor: input.amountMinor,
              commissionMinor: input.commissionMinor,
              provider: input.provider,
              note,
              offerId: input.offerId ?? null,
              /* Every one-to-one hold is exclusive, which is also the column
                 default: writing it explicitly here is housekeeping, and it
                 never actually changes what an ordinary checkout would have
                 gotten anyway. */
              exclusive: true,
              lessonSessionId: null,
              expiresAt,
            })
            .onConflictDoUpdate({
              target: [bookingHolds.teacherProfileId, bookingHolds.startsAt],
              /* S7: the slot index is now partial (`WHERE exclusive = true`),
                 so the inference predicate has to say so, on top of the
                 takeover predicate below. Without this, Postgres cannot tell
                 which unique index this ON CONFLICT is even talking about. */
              targetWhere: sql`${bookingHolds.exclusive} = true`,
              set: {
                reference: sql`excluded.reference`,
                gigId: sql`excluded.gig_id`,
                studentId: sql`excluded.student_id`,
                endsAt: sql`excluded.ends_at`,
                durationMinutes: sql`excluded.duration_minutes`,
                timezone: sql`excluded.timezone`,
                region: sql`excluded.region`,
                currency: sql`excluded.currency`,
                amountMinor: sql`excluded.amount_minor`,
                commissionMinor: sql`excluded.commission_minor`,
                provider: sql`excluded.provider`,
                note: sql`excluded.note`,
                /* Taken over, not carried across. The previous holder's plan is not
                   this holder's, and a stale offer id here would attach one
                   student's session to another student's payment. `excluded` is the
                   row this statement proposed, so an ordinary checkout taking a
                   lapsed offer hold over correctly writes null. */
                offerId: sql`excluded.offer_id`,
                /* Housekeeping, matching the values() side: never actually
                   changes value for a one-to-one row, since `excluded.exclusive`
                   is always true on this branch. */
                exclusive: sql`excluded.exclusive`,
                expiresAt: sql`excluded.expires_at`,
                /* The previous holder's payment intent and booking are not this
                   holder's. Carrying either across would attach one student's
                   money to another student's lesson. */
                providerRef: null,
                bookingId: null,
                status: "pending",
                consumedAt: null,
                updatedAt: sql`now()`,
              },
              /* The whole guard, in one predicate. A consumed hold has been paid
                 for and is never taken over. A hold whose expiry is still ahead
                 belongs to somebody who is mid-checkout. Anything else is fair
                 game, including a hold released by a cancellation, which sets its
                 expiry to now precisely so the slot becomes bookable again. */
              setWhere: sql`${bookingHolds.status} <> 'consumed' and ${bookingHolds.expiresAt} <= now()`,
            })
            .returning();

      /* No row means the action predicate matched nothing: someone else holds
         this instant (or this occurrence's seat, for a seat hold), or has
         already paid for it. */
      return row ? { ok: true, hold: row, reused: false } : { ok: false, reason: "slot_taken" };
    } catch (error) {
      if (attempt === 0 && isUniqueViolation(error)) continue;
      throw error;
    }
  }

  /* Unreachable: the loop above either returns or rethrows. */
  return { ok: false, reason: "slot_taken" };
}

/**
 * Is somebody part way through paying for this plan right now?
 *
 * Lives here because nothing outside this module reads `booking_holds`, and the
 * question belongs to `src/lib/chat/offers.ts`: an offer that still has live
 * holds against it has a student sitting on a card form, and withdrawing,
 * declining or expiring it out from under them writes a state the payment is
 * about to contradict.
 *
 * It is deliberately NOT the whole answer. `claimHold` still honours a hold that
 * lapsed but was never taken over, so a student who finishes a slow bank
 * redirect twenty minutes later pays against holds this returns false for. That
 * residual window is closed at the other end, by `markOfferAccepted` accepting
 * an offer out of `expired`, `withdrawn` or `declined`: money that moved wins
 * over a state a sweep or a click set while it was moving.
 */
export async function liveHoldsForOffer(tx: DbOrTx, offerId: string): Promise<boolean> {
  const rows = await tx
    .select({ id: bookingHolds.id })
    .from(bookingHolds)
    .where(
      and(
        eq(bookingHolds.offerId, offerId),
        eq(bookingHolds.status, "pending"),
        gt(bookingHolds.expiresAt, sql`now()`),
      ),
    )
    .limit(1);

  return rows.length > 0;
}

export async function holdByReference(reference: string): Promise<BookingHold | null> {
  const db = getDb();
  if (!db) return null;
  return holdByReferenceIn(db, reference);
}

/**
 * The same read on a caller's handle.
 *
 * Fulfilment needs it: once the claim has run inside the transaction, a read on
 * the pooled client would be a different connection and would not see the
 * transaction's own uncommitted work, so the answer to "what does this
 * reference look like now" has to come from the same handle that changed it.
 */
export async function holdByReferenceIn(
  tx: DbOrTx,
  reference: string,
): Promise<BookingHold | null> {
  const [row] = await tx
    .select()
    .from(bookingHolds)
    .where(eq(bookingHolds.reference, reference))
    .limit(1);

  return row ?? null;
}

/**
 * Records the Stripe PaymentIntent id or the PayHere order id on the hold.
 *
 * For reconciliation only. Fulfilment never looks a hold up by this: it matches
 * on our own reference, which is the value we sent the provider and the value
 * the provider sends back, so a provider id that arrives mangled or reused
 * cannot attach a payment to the wrong lesson.
 */
export async function attachProviderRef(reference: string, providerRef: string): Promise<void> {
  const db = requireDb();
  await db.update(bookingHolds).set({ providerRef }).where(eq(bookingHolds.reference, reference));
}

/**
 * Marks the hold consumed and returns it, or null when the reference no longer
 * owns its slot.
 *
 * The predicate is `status = 'pending'` and says nothing at all about expiry.
 * A hold that lapsed but was never taken over still belongs to the student who
 * took it: expiry frees a slot for other people to claim, it does not cancel a
 * payment that was already in flight. Losing a paid lesson because a card form
 * took sixteen minutes would be indefensible.
 *
 * MUST be called inside the fulfilment transaction. The UPDATE takes a row
 * lock, so a second delivery for the same reference waits for the first to
 * commit and then finds nothing pending.
 */
export async function claimHold(tx: DbOrTx, reference: string): Promise<BookingHold | null> {
  const [row] = await tx
    .update(bookingHolds)
    .set({ status: "consumed", consumedAt: new Date() })
    .where(and(eq(bookingHolds.reference, reference), eq(bookingHolds.status, "pending")))
    .returning();

  return row ?? null;
}

/**
 * Hands a claimed hold back, used only when fulfilment rejects after claiming.
 *
 * An amount that does not match, or a gig that has vanished, means no booking
 * is written; leaving the hold consumed would lock that instant out of the
 * teacher's calendar forever with nothing to show for it. Restoring it lets the
 * student try again and lets the slot lapse normally if they do not.
 */
export async function unclaimHold(tx: DbOrTx, reference: string): Promise<void> {
  await tx
    .update(bookingHolds)
    .set({ status: "pending", consumedAt: null })
    .where(and(eq(bookingHolds.reference, reference), eq(bookingHolds.status, "consumed")));
}

/**
 * Points a consumed hold at the booking it produced.
 *
 * Written at the end of fulfilment rather than at claim time, because the
 * booking row does not exist until after the hold has been claimed. It is what
 * lets the checkout status endpoint answer "yes, this reference became a real
 * booking" from the hold alone.
 */
export async function attachHoldBooking(
  tx: DbOrTx,
  reference: string,
  bookingId: string,
): Promise<void> {
  await tx
    .update(bookingHolds)
    .set({ bookingId })
    .where(eq(bookingHolds.reference, reference));
}

/**
 * Frees the slot after a cancellation.
 *
 * The expiry moves to now as well as the status, because the takeover predicate
 * in `takeHold` reads both: a released hold with a future expiry would keep the
 * instant locked until the original fifteen minutes ran out, and a student
 * cancelling in order to rebook an hour later would be told their own teacher
 * was busy.
 */
export async function releaseHold(tx: DbOrTx, reference: string): Promise<void> {
  await tx
    .update(bookingHolds)
    .set({ status: "released", expiresAt: new Date() })
    .where(eq(bookingHolds.reference, reference));
}

/**
 * Moves a consumed hold to a new instant for a reschedule.
 *
 * Returns false when the target slot is taken, which is a 23505 on
 * booking_holds_slot_uidx caught here and never rethrown: "that time was just
 * taken" is a field error the student can act on, not a 500.
 *
 * The sweep first removes any row sitting on the target instant that `takeHold`
 * would itself have taken over, meaning anything neither consumed nor still
 * live. Those rows are invisible to the availability engine, whose busy query
 * ignores them, but they still occupy the unique index, so without the sweep a
 * slot that looks free would refuse every reschedule onto it.
 */
export async function moveHold(
  tx: DbOrTx,
  reference: string,
  startsAt: Date,
  endsAt: Date,
): Promise<boolean> {
  const [current] = await tx
    .select({ id: bookingHolds.id, teacherProfileId: bookingHolds.teacherProfileId })
    .from(bookingHolds)
    .where(eq(bookingHolds.reference, reference))
    .limit(1);

  if (!current) return false;

  await tx
    .delete(bookingHolds)
    .where(
      and(
        eq(bookingHolds.teacherProfileId, current.teacherProfileId),
        eq(bookingHolds.startsAt, startsAt),
        sql`${bookingHolds.status} <> 'consumed'`,
        sql`${bookingHolds.expiresAt} <= now()`,
      ),
    );

  try {
    const [moved] = await tx
      .update(bookingHolds)
      .set({ startsAt, endsAt })
      .where(eq(bookingHolds.id, current.id))
      .returning({ id: bookingHolds.id });

    return Boolean(moved);
  } catch (error) {
    if (isUniqueViolation(error)) return false;
    throw error;
  }
}

/**
 * The only definition of "this teacher is not free then".
 *
 * Reads holds and never joins `bookings`, so a checkout that has started but
 * not yet paid already blocks the slot, and a cancelled booking frees it the
 * moment its hold is released. Overlap rather than containment, so an interval
 * that begins before the window and runs into it still counts.
 */
export async function busyIntervals(
  teacherProfileId: string,
  from: Date,
  to: Date,
): Promise<BusyInterval[]> {
  const db = getDb();
  if (!db) return [];

  const rows = await db
    .select({ start: bookingHolds.startsAt, end: bookingHolds.endsAt })
    .from(bookingHolds)
    .where(
      and(
        eq(bookingHolds.teacherProfileId, teacherProfileId),
        lt(bookingHolds.startsAt, to),
        gt(bookingHolds.endsAt, from),
        liveHold,
      ),
    );

  return rows.map((row) => ({ start: row.start, end: row.end }));
}
