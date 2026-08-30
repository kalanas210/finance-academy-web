"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, eq, ne, sql } from "drizzle-orm";

import { refundOutlook } from "@/components/bookings/booking-list";
import { audit } from "@/lib/audit";
import { slotsForGig } from "@/lib/availability-queries";
import { bookingByReference, type BookingDetail } from "@/lib/booking-queries";
import type { BookingNotification } from "@/lib/booking/api-types";
import { moveHold, releaseHold } from "@/lib/booking/holds";
import { evaluateBookingChange, type BookingActor } from "@/lib/booking/policy";
import { requireDb } from "@/lib/db";
import {
  bookings,
  ledgerEntries,
  lessonSessions,
  teacherProfiles,
  user as userTable,
} from "@/lib/db/schema";
import { sendBookingNotifications, siteUrl } from "@/lib/email";
import {
  discardLessonRoom,
  ensureLessonRoom,
  lessonUrl,
  releaseLessonRoom,
} from "@/lib/lessons/room";
import { splitCommission } from "@/lib/money";
import { refundPaypalCapture } from "@/lib/paypal";
import { getCurrentUser } from "@/lib/session";
import { getStripe } from "@/lib/stripe";
import { profileForUser } from "@/lib/teacher-queries";
/* Type-only, and therefore erased at compile time: it adds nothing to the
   action surface this module publishes. */
import type { ActionState } from "@/lib/teacher-actions";

/**
 * Changing a booking after it has been paid for: cancel, move, and waive.
 *
 * Three rules run through all of it.
 *
 * First, `evaluateBookingChange` in `src/lib/booking/policy.ts` is the only
 * definition of the 24 hour rule. Nothing here re-derives it, and nothing here
 * decides what is refunded. The action's job is to turn one outcome into rows.
 *
 * Second, ownership is re-derived from the session on every write. The form
 * carries a reference, and a reference is a suggestion from a browser: whoever
 * submitted it, the row is loaded through `bookingByReference`, which answers
 * null unless the caller is that booking's student, its teacher, or an admin.
 * A Server Action is a network endpoint whether or not the page that offers the
 * button was ever rendered.
 *
 * Third, `payments.refunded_minor` is never written here. That column records
 * money that actually came back, and this module only ever decides that money
 * is owed. For Stripe the refund is requested through the API and confirmed by
 * the `charge.refunded` webhook, which is what sets the column. For PayHere
 * there is no refund API at all, so the money stays owed until a person sends
 * it, and none of the copy below tells a student their refund is on its way
 * when nobody has sent it.
 *
 * Fourth, every call to Whereby happens AFTER the transaction that decided the
 * change has committed, never inside it. A cancellation releases the room, a
 * reschedule discards the old one and asks for a new one, and all three helpers
 * in `src/lib/lessons/room.ts` swallow their own failures. The database is the
 * record of what happened to a lesson; a video provider being unreachable must
 * not be able to undo it.
 */

/** Every string this module reads from a form: trimmed and length-capped. */
function field(form: FormData, name: string, max = 500) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

type Loaded = {
  detail: BookingDetail;
  actor: BookingActor;
  actorId: string;
};

/**
 * The booking this caller is actually allowed to change, or null.
 *
 * `viewerRole` doubles as the policy actor, which is deliberate: the person the
 * database says is the teacher on this row is the person the policy treats as
 * the teacher, with no second decision in between that could disagree.
 */
async function load(reference: string): Promise<Loaded | null> {
  if (!reference) return null;

  const user = await getCurrentUser();
  if (!user) return null;

  const profile = await profileForUser(user.id);
  const detail = await bookingByReference(reference, {
    userId: user.id,
    isAdmin: Boolean(user.isAdmin),
    teacherProfileId: profile?.id ?? null,
  });

  if (!detail) return null;

  return { detail, actor: detail.viewerRole, actorId: user.id };
}

/** The teacher's mailbox, which the detail read deliberately does not carry. */
async function teacherEmail(teacherProfileId: string | null): Promise<string | null> {
  if (!teacherProfileId) return null;

  const db = requireDb();
  const [row] = await db
    .select({ email: userTable.email })
    .from(teacherProfiles)
    .innerJoin(userTable, eq(userTable.id, teacherProfiles.userId))
    .where(eq(teacherProfiles.id, teacherProfileId))
    .limit(1);

  return row?.email ?? null;
}

/**
 * The email payload for a booking that already exists.
 *
 * Returns null when a piece the templates cannot do without is missing, which
 * for a booking written by S4 fulfilment never happens. Older guest rows from
 * the retired wizard have no student account behind them, and sending nothing
 * beats sending a receipt addressed to nobody.
 */
async function notification(detail: BookingDetail): Promise<BookingNotification | null> {
  const { booking, gig, teacher, student } = detail;
  if (!student || !teacher) return null;

  const email = await teacherEmail(booking.teacherProfileId);
  if (!email) return null;

  return {
    reference: booking.reference,
    bookingId: booking.id,
    lessonSessionId: booking.lessonSessionId ?? "",
    studentName: student.name,
    studentEmail: student.email,
    teacherName: teacher.displayName,
    teacherEmail: email,
    gigTitle: gig?.title ?? booking.packageLabel ?? "Lesson",
    subject: gig?.subject ?? booking.guestSubject ?? "",
    startsAt: booking.startsAt.toISOString(),
    endsAt: booking.endsAt.toISOString(),
    durationMinutes: Math.max(
      0,
      Math.round((booking.endsAt.getTime() - booking.startsAt.getTime()) / 60_000),
    ),
    studentTimezone: booking.timezone,
    teacherTimezone: teacher.timezone,
    /* Both frozen on the booking row at payment time. A cancellation is not the
       moment to re-detect a region or re-read a price. */
    region: booking.region ?? "global",
    currency: booking.currency ?? "USD",
    amountMinor: booking.amountMinor ?? 0,
    provider: providerOf(detail),
    manageUrl: `${siteUrl()}/account/bookings/${booking.reference}`,
    /* `lessonUrl` answers "" for a null id, which is exactly the legacy guest
       row this function already guards against above, so the templates drop the
       join link rather than pointing at "/lessons/". */
    lessonUrl: lessonUrl(booking.lessonSessionId),
    icsSequence: booking.icsSequence,
  };
}

/** What actually took the money, falling back to the hold's frozen choice. */
function providerOf(detail: BookingDetail): BookingNotification["provider"] {
  return detail.payment?.provider ?? detail.hold?.provider ?? "manual";
}

/* ────────────────────────────────────────────────────────────────────────────
   Cancelling
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Cancels a booking, and records what that costs.
 *
 * One transaction writes four things that have to agree: the booking's status
 * and who cancelled it, the lesson session, the hold released so the teacher's
 * slot is bookable again immediately, and a compensating ledger row for the
 * refund. The compensating row is why the original is never touched: the ledger
 * is the record S7 pays teachers from, and rewriting history there would leave
 * no way to see that a refund ever happened.
 *
 * The provider refund is requested afterwards, outside the transaction, because
 * a network call has no business holding a database lock and because the
 * database state is already correct without it. If Stripe is unreachable the
 * booking is still cancelled, the ledger still balances, and the money is
 * chased by hand from the same report that covers PayHere.
 */
export async function cancelBookingAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const reference = field(form, "reference", 40);
  const reason = field(form, "reason", 500);

  const loaded = await load(reference);
  if (!loaded) {
    return { error: "We could not find that booking on your account. Please refresh and try again." };
  }

  const { detail, actor, actorId } = loaded;
  const { booking } = detail;

  const outcome = evaluateBookingChange({
    now: new Date(),
    startsAt: booking.startsAt,
    actor,
    intent: "cancel",
    status: booking.status,
    amountMinor: booking.amountMinor ?? 0,
    feeWaived: booking.feeWaived,
  });

  if (!outcome.allowed) return { error: outcome.message };

  const db = requireDb();
  const refund = splitCommission(outcome.refundMinor);

  const cancelled = await db.transaction(async (tx) => {
    /*
     * Scoped to `status = 'confirmed'` as well as to the id, so two clicks a
     * second apart cannot both write a cancellation and two compensating ledger
     * rows. The second finds nothing and says so.
     */
    const [row] = await tx
      .update(bookings)
      .set({
        status: "cancelled",
        cancelledAt: new Date(),
        cancelledBy: actorId,
        cancellationReason: reason || null,
      })
      .where(and(eq(bookings.id, booking.id), eq(bookings.status, "confirmed")))
      .returning({ id: bookings.id });

    if (!row) return null;

    /*
     * One booking per session for a one-to-one lesson, but a group occurrence's
     * session is shared by every seat sold on it (S7). Cancelling this seat must
     * not cancel the class, or tear down the Whereby room, out from under
     * students who are still confirmed on the same session: it only does that
     * once THIS was the last live seat.
     *
     * `SELECT ... FOR UPDATE` on the session row first, so two students
     * cancelling their seats within the same instant serialise rather than both
     * reading "one other seat left" and neither ending the session. Whichever
     * transaction commits first is counted by the second's `COUNT`, exactly the
     * same lock-then-count shape `fulfilPayment` uses to sell seats.
     */
    let sessionEnded = false;
    if (booking.lessonSessionId) {
      await tx
        .select({ id: lessonSessions.id })
        .from(lessonSessions)
        .where(eq(lessonSessions.id, booking.lessonSessionId))
        .for("update");

      const [{ n: remainingSeats }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(bookings)
        .where(
          and(
            eq(bookings.lessonSessionId, booking.lessonSessionId),
            ne(bookings.status, "cancelled"),
            ne(bookings.id, booking.id),
          ),
        );

      sessionEnded = remainingSeats === 0;

      if (sessionEnded) {
        await tx
          .update(lessonSessions)
          .set({ status: "cancelled" })
          .where(eq(lessonSessions.id, booking.lessonSessionId));
      }
    }

    /* Sets the expiry to now as well as the status, which is what actually
       frees the instant: `takeHold`'s takeover predicate reads both. */
    await releaseHold(tx, booking.reference);

    /*
     * The compensating entry, and only when money is genuinely coming back. A
     * late cancellation leaves the payment with the teacher, so the original
     * booking row already says the right thing and a row of three zeros would
     * be noise in the one table a payout run reads.
     *
     * All three numbers are negated, never just the gross: a payout batch sums
     * `net_minor`, and a refund that reversed the gross while leaving the net
     * intact would pay the teacher for a lesson nobody had.
     */
    if (outcome.refundMinor > 0 && booking.currency) {
      await tx.insert(ledgerEntries).values({
        bookingId: booking.id,
        paymentId: detail.payment?.id ?? null,
        teacherProfileId: booking.teacherProfileId,
        type: "refund",
        grossMinor: -refund.grossMinor,
        commissionMinor: -refund.commissionMinor,
        netMinor: -refund.netMinor,
        currency: booking.currency,
        note: `Cancelled by ${actor}`,
      });
    }

    await audit({
      actorId,
      action: "booking.cancelled",
      entityType: "booking",
      entityId: booking.id,
      detail: {
        reference: booking.reference,
        actor,
        reason: outcome.reason,
        hoursUntilStart: Math.round(outcome.hoursUntilStart * 100) / 100,
        refundMinor: outcome.refundMinor,
        forfeitMinor: outcome.forfeitMinor,
        currency: booking.currency,
        cancellationReason: reason || null,
        /* Present for every group seat cancellation, absent for a one-to-one
           booking (which has nothing to disagree about): whether this seat
           leaving is what ended the class, or just thinned it. */
        ...(booking.lessonSessionId ? { sessionEnded } : {}),
      },
      db: tx,
    });

    return { sessionEnded };
  });

  if (!cancelled) {
    return { error: "That booking has already been cancelled. Refresh the page to see where it stands." };
  }

  const provider = providerOf(detail);
  /* The same sentence the confirm panel showed before they clicked, so nothing
     about the money changes wording between the button and the inbox. */
  const refundMessage = refundOutlook(
    provider,
    outcome.refundMinor,
    outcome.forfeitMinor,
    booking.currency,
  );

  /*
   * Stripe only, and only when money is owed. The idempotency key is the
   * booking id, so a retried submission or a double delivery of this action
   * cannot refund the same lesson twice; Stripe returns the original refund
   * instead of making a second one.
   *
   * A failure here is logged and swallowed. The student's booking is already
   * cancelled and the ledger already says they are owed the money, which is the
   * state a person needs in order to finish the job by hand. Throwing would
   * show them an error for something that did succeed.
   */
  const charge = detail.payment;
  if (
    provider === "stripe" &&
    outcome.refundMinor > 0 &&
    charge?.providerPaymentId &&
    /* Only a charge that actually settled can be refunded. A failed attempt
       carries a PaymentIntent id too, and asking Stripe to refund one would be
       an error we log for nothing. */
    charge.status === "paid"
  ) {
    /* What is still refundable on this charge, which is not always what the
       policy says is owed: an admin may already have recorded a partial refund,
       and asking for more than remains is an error rather than a bigger refund.
       The ledger keeps the full figure either way, so a shortfall stays visible
       instead of quietly disappearing. */
    const remaining = Math.max(0, charge.amountMinor - charge.refundedMinor);
    const amount = Math.min(outcome.refundMinor, remaining);

    const stripe = amount > 0 ? getStripe() : null;
    if (stripe) {
      try {
        await stripe.refunds.create(
          {
            payment_intent: charge.providerPaymentId,
            amount,
            metadata: { reference: booking.reference },
          },
          { idempotencyKey: `refund-${booking.id}` },
        );
      } catch (error) {
        console.error(
          `[booking] Stripe refund failed for ${booking.reference}; ${outcome.refundMinor} minor units are still owed.`,
          error,
        );
      }
    }
  }

  /*
   * PayPal, and only for a FULL refund of what remains.
   *
   * `refundPaypalCapture` (src/lib/paypal.ts) refunds a capture in full: it
   * was built for the one case S7 actually needs it for, an occurrence that
   * filled up mid-payment, which is always a full refund of that one seat's
   * charge. The cancellation policy can produce a genuinely PARTIAL amount
   * (the teacher waiving only part of a late-cancellation forfeit), and
   * asking PayPal's refund API for less than the full remaining balance is a
   * different call this codebase does not make yet. Rather than silently
   * refunding the wrong amount, a partial case here is left exactly like
   * PayHere: recorded, and a person finishes it by hand from the same report.
   *
   * Same idempotency shape as Stripe's: `PayPal-Request-Id` inside
   * `refundPaypalCapture` is keyed to the capture id, so a retried submission
   * or a double delivery of this action cannot refund the same lesson twice.
   */
  if (
    provider === "paypal" &&
    outcome.refundMinor > 0 &&
    charge?.providerPaymentId &&
    charge.status === "paid"
  ) {
    const remaining = Math.max(0, charge.amountMinor - charge.refundedMinor);

    if (outcome.refundMinor >= remaining && remaining > 0) {
      try {
        await refundPaypalCapture(charge.providerPaymentId);
      } catch (error) {
        console.error(
          `[booking] PayPal refund failed for ${booking.reference}; ${outcome.refundMinor} minor units are still owed.`,
          error,
        );
      }
    } else if (remaining > 0) {
      console.error(
        `[booking] ${booking.reference} owes a PARTIAL PayPal refund (${outcome.refundMinor} of ${remaining} minor units), which is not automated. It needs a person.`,
      );
    }
  }

  /*
   * The video room, torn down in the same swallow-and-log style as the refund
   * above and for the same reason: the cancellation is already committed, so a
   * failure here is a job for a person and not an error to show the student.
   *
   * `releaseLessonRoom` nulls the two room urls BEFORE it calls Whereby, so
   * even if the delete fails there is no live door left on a row that pages are
   * still rendering. A student walking into a lesson that is not happening is
   * the failure worth designing against; an orphan room at Whereby that nobody
   * holds the address to expires on its own. It keeps the meeting id and room
   * name on the row, because a lesson can be cancelled AFTER it ran and its
   * recording still has to be findable when Whereby finishes uploading it.
   *
   * Gated on `cancelled.sessionEnded`: for a group seat with other confirmed
   * seats still on the same session, the transaction above deliberately left
   * `lesson_sessions` alone, and tearing down the room here would delete the
   * meeting every remaining seat-holder is still supposed to join.
   */
  if (booking.lessonSessionId && cancelled.sessionEnded) {
    await releaseLessonRoom(booking.lessonSessionId, "cancelled");
  }

  revalidatePath("/account/bookings");
  revalidatePath(`/account/bookings/${booking.reference}`);
  revalidatePath("/teacher/bookings");
  if (booking.lessonSessionId) revalidatePath(`/lessons/${booking.lessonSessionId}`);

  const notify = await notification(detail);
  if (notify) {
    /* Scheduled rather than awaited: a slow mailer must not hold up the answer
       to somebody who has just cancelled a lesson and wants to see it gone. */
    after(() => sendBookingNotifications({ kind: "cancelled", booking: notify, refundMessage }));
  }

  return { ok: `This lesson is cancelled. ${refundMessage}` };
}

/* ────────────────────────────────────────────────────────────────────────────
   Moving a lesson
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Moves a booking to a new time, keeping everything else.
 *
 * Same booking, same reference, same payment, same ledger row: nothing about
 * the money changes, so nothing about the money is rewritten. What moves is the
 * hold, and that is what makes the new slot exclusive: the unique index on
 * (teacher_profile_id, starts_at) refuses the update if somebody took the time
 * while this form was open, which arrives here as a field error rather than a
 * five hundred.
 *
 * `ics_sequence` is bumped and the reminder stamps are cleared in the same
 * statement. A calendar client treats a re-sent invitation with the same UID
 * and a higher sequence as an update to the event it already holds, and a
 * reminder stamp left set would mean the student never hears about the new
 * time.
 */
export async function rescheduleBookingAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const reference = field(form, "reference", 40);
  const startISO = field(form, "start", 40);

  const loaded = await load(reference);
  if (!loaded) {
    return { error: "We could not find that booking on your account. Please refresh and try again." };
  }

  const { detail, actor, actorId } = loaded;
  const { booking, gig } = detail;

  const outcome = evaluateBookingChange({
    now: new Date(),
    startsAt: booking.startsAt,
    actor,
    intent: "reschedule",
    status: booking.status,
    amountMinor: booking.amountMinor ?? 0,
    feeWaived: booking.feeWaived,
  });

  if (!outcome.allowed) return { error: outcome.message };

  if (!startISO) return { fieldErrors: { start: "Please choose a new time." } };

  const target = new Date(startISO);
  if (Number.isNaN(target.getTime())) {
    return { fieldErrors: { start: "That is not a time we recognise. Please pick one from the calendar." } };
  }

  if (!gig) {
    return {
      error:
        "This lesson is no longer offered, so it cannot be moved. Cancel it instead, or message your teacher.",
    };
  }

  const db = requireDb();

  /*
   * A group occurrence's session is shared by every seat sold on it (S7).
   * Moving it is a class-wide decision - it changes the time for every other
   * confirmed seat-holder too, none of whom consented to this form submission
   * - so one seat-holder rescheduling their own booking is refused outright
   * rather than silently dragging everyone else's lesson along with it.
   *
   * Checked here, before the grid is even built, so the student is not walked
   * through picking a new time only to be refused at the end. Re-checked
   * (under lock) inside the transaction below, since a seat could be sold
   * between this read and that write.
   */
  if (booking.lessonSessionId) {
    const [{ n: otherSeats }] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(bookings)
      .where(
        and(
          eq(bookings.lessonSessionId, booking.lessonSessionId),
          ne(bookings.status, "cancelled"),
          ne(bookings.id, booking.id),
        ),
      );

    if (otherSeats > 0) {
      return {
        error:
          "This is a shared class with other students booked in, so it cannot be moved from a single seat. Ask your teacher to reschedule the class for everyone.",
      };
    }
  }

  const bookedMinutes = Math.round(
    (booking.endsAt.getTime() - booking.startsAt.getTime()) / 60_000,
  );

  /*
   * A teacher who has since shortened or lengthened this lesson would otherwise
   * hand the student a different lesson from the one they paid for, because the
   * grid below is generated at the gig's CURRENT duration. Refusing is the safe
   * direction: nobody loses money by being asked to talk to their teacher.
   */
  if (gig.durationMinutes !== bookedMinutes) {
    return {
      error: `This lesson was booked as ${bookedMinutes} minutes and your teacher now offers ${gig.durationMinutes}. Message them and we will move it by hand.`,
    };
  }

  /*
   * Re-derived here, from the same `slotsForGig` the picker read. The browser
   * cannot invent a time: a start that is not in this grid is one the teacher
   * never offered, whatever the form says.
   */
  const grid = await slotsForGig({ gigId: gig.id, studentTimezone: booking.timezone });
  if (!grid) {
    return {
      error:
        "This lesson is not open for booking right now, so it cannot be moved. Cancel it instead, or message your teacher.",
    };
  }

  const slot = Object.values(grid.days)
    .flat()
    .find((candidate) => Date.parse(candidate.start) === target.getTime());

  if (!slot) {
    return {
      fieldErrors: { start: "That time is not open any more. Please pick another one from the calendar." },
    };
  }

  const newStart = new Date(slot.start);
  const newEnd = new Date(slot.end);
  const previousStartsAt = booking.startsAt.toISOString();

  /*
   * Read BEFORE the transaction nulls it, because Whereby has no way to change
   * a meeting's endDate. A moved lesson that kept its room would keep a door
   * that closes fifteen minutes after the OLD end, which for a lesson moved
   * later means a room that is already shut when the two of them arrive.
   *
   * The urls are cleared inside the transaction, so the new times and the shut
   * doors land in one commit; the network delete happens after, when a failure
   * can no longer roll anything back. `detail.session` is already loaded, so
   * this costs no extra query.
   */
  const previousMeetingId = detail.session?.wherebyMeetingId ?? null;

  const moved = await db.transaction(async (tx) => {
    /*
     * The authoritative re-check of the shared-session refusal above, done
     * first and under lock so it settles before anything is written: a seat
     * could have been sold on this occurrence in the moment between that read
     * and this transaction opening. Locking here (rather than only counting)
     * means a concurrent seat purchase either lands before this reads the
     * count (and this refuses) or waits behind this transaction entirely
     * (and sees the still-current time once it proceeds) - never a torn state
     * where both believe they acted on the same known set of seats.
     *
     * Nothing has been written yet at this point, so returning early here
     * needs no rollback: the transaction commits with zero statements issued.
     */
    if (booking.lessonSessionId) {
      await tx
        .select({ id: lessonSessions.id })
        .from(lessonSessions)
        .where(eq(lessonSessions.id, booking.lessonSessionId))
        .for("update");

      const [{ n: otherSeats }] = await tx
        .select({ n: sql<number>`count(*)::int` })
        .from(bookings)
        .where(
          and(
            eq(bookings.lessonSessionId, booking.lessonSessionId),
            ne(bookings.status, "cancelled"),
            ne(bookings.id, booking.id),
          ),
        );

      if (otherSeats > 0) return "shared" as const;
    }

    /*
     * Otherwise, because it is the only statement here that can fail on a
     * race, and everything after it is bookkeeping that only makes sense once
     * the slot is ours.
     *
     * `moveHold` swallows the unique violation and answers false, which leaves
     * this transaction in Postgres' aborted state. Nothing else is issued after
     * that: the COMMIT drizzle sends next is turned into a rollback by the
     * server, so the whole attempt disappears and the student gets a field
     * error rather than a five hundred.
     */
    const took = await moveHold(tx, booking.reference, newStart, newEnd);
    if (!took) return false;

    const [row] = await tx
      .update(bookings)
      .set({
        startsAt: newStart,
        endsAt: newEnd,
        icsSequence: booking.icsSequence + 1,
        reminder24SentAt: null,
        reminder1SentAt: null,
      })
      .where(and(eq(bookings.id, booking.id), eq(bookings.status, "confirmed")))
      .returning({ id: bookings.id });

    if (!row) return false;

    if (booking.lessonSessionId) {
      await tx
        .update(lessonSessions)
        .set({
          startsAt: newStart,
          endsAt: newEnd,
          /* The teacher's reminders hang off the session rather than the
             booking, and they are as stale as the student's now. */
          teacherReminder24SentAt: null,
          teacherReminder1SentAt: null,
          /* The doors are shut in the same statement as the new times, so no
             moment exists where the row says "half past four" and hands out a
             room built to close at half past three. Nulling `room_url` is also
             what re-arms the compare-and-set in `ensureLessonRoom`, which
             refuses to create a room for a row that already has one.

             `whereby_meeting_id` and `whereby_room_name` are deliberately left
             alone until the replacement overwrites them. They are the only keys
             a Whereby webhook can be matched back to this lesson on, and
             clearing them here would make any event still in flight for the old
             room resolve to nothing. */
          roomUrl: null,
          hostRoomUrl: null,
        })
        .where(eq(lessonSessions.id, booking.lessonSessionId));
    }

    await audit({
      actorId,
      action: "booking.rescheduled",
      entityType: "booking",
      entityId: booking.id,
      detail: {
        reference: booking.reference,
        actor,
        from: previousStartsAt,
        to: newStart.toISOString(),
        icsSequence: booking.icsSequence + 1,
      },
      db: tx,
    });

    return true;
  });

  if (moved === "shared") {
    return {
      error:
        "This is a shared class with other students booked in, so it cannot be moved from a single seat. Ask your teacher to reschedule the class for everyone.",
    };
  }

  if (!moved) {
    return {
      fieldErrors: { start: "That time was just taken. Please pick another one from the calendar." },
    };
  }

  /*
   * The old room is thrown away and a new one built for the new times. Both
   * calls swallow their own failures: the lesson has moved either way, and the
   * lesson page re-acquires a room on its next render, so the worst case is a
   * student who opens the page early and reads "the room is not ready yet".
   *
   * Order matters. The discard first, so a Whereby rate limit cannot leave us
   * having created the replacement and abandoned the original.
   */
  if (booking.lessonSessionId) {
    await discardLessonRoom(previousMeetingId);
    await ensureLessonRoom(booking.lessonSessionId);
  }

  revalidatePath("/account/bookings");
  revalidatePath(`/account/bookings/${booking.reference}`);
  revalidatePath("/teacher/bookings");
  if (booking.lessonSessionId) revalidatePath(`/lessons/${booking.lessonSessionId}`);

  const notify = await notification(detail);
  if (notify) {
    after(() =>
      sendBookingNotifications({
        kind: "rescheduled",
        /* The moved instants and the bumped sequence, since `detail` was read
           before the update and still describes the old time. */
        booking: {
          ...notify,
          startsAt: newStart.toISOString(),
          endsAt: newEnd.toISOString(),
          icsSequence: booking.icsSequence + 1,
        },
        previousStartsAt,
      }),
    );
  }

  return { ok: "This lesson has been moved. We have emailed both of you the new time." };
}

/* ────────────────────────────────────────────────────────────────────────────
   Waiving the late change fee
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Lets a student cancel inside the 24 hour window without forfeiting.
 *
 * The void FormData shape used elsewhere for row buttons: no ActionState, and a
 * silent return on anything that does not check out, because there is nowhere
 * on a row to put a sentence.
 *
 * This does not cancel anything. It sets one flag, and the next time the policy
 * is asked about this booking it answers "late, but waived", which refunds in
 * full. Keeping the two apart means the student still chooses, which is the
 * point: a teacher waiving the fee is an offer, not a decision made for them.
 */
export async function waiveCancellationFeeAction(form: FormData): Promise<void> {
  const reference = field(form, "reference", 40);
  const loaded = await load(reference);
  if (!loaded) return;

  const { detail, actor, actorId } = loaded;

  /* The student is the person the waiver is for; they cannot grant it to
     themselves. */
  if (actor !== "teacher" && actor !== "admin") return;

  const db = requireDb();
  const [row] = await db
    .update(bookings)
    .set({ feeWaived: true })
    .where(and(eq(bookings.id, detail.booking.id), eq(bookings.status, "confirmed")))
    .returning({ id: bookings.id });

  /* No row means it was cancelled or completed while the page was open, and an
     audit line claiming a waiver that changed nothing would be a lie. */
  if (!row) return;

  await audit({
    actorId,
    action: "booking.fee_waived",
    entityType: "booking",
    entityId: detail.booking.id,
    detail: { reference: detail.booking.reference, actor },
  });

  revalidatePath("/teacher/bookings");
  revalidatePath(`/account/bookings/${detail.booking.reference}`);
}
