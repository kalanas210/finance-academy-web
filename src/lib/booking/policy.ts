import { splitCommission } from "@/lib/money";

/**
 * The 24 hour cancellation and reschedule rule.
 *
 * This is the ONLY definition of the rule in the codebase. The cancel action,
 * the reschedule action, the copy on the booking page and any admin view all
 * read `evaluateBookingChange`, so what a student is told and what the server
 * then does cannot drift apart.
 *
 * Pure: no database, no server-only, no next/*. Feed it a booking row's
 * fields, `now`, who is asking and what they want, and it answers whether the
 * change is allowed, what the money does, and the sentence to show.
 *
 * The locked rules it encodes:
 *  - free reschedule or cancel 24 hours or more before the start,
 *  - under 24 hours the payment is forfeited, and the teacher may waive that,
 *  - a teacher no-show is a full refund.
 *
 * Two readings the contract froze, because the locked wording left them open:
 *  - a teacher or an admin cancelling is ALWAYS a full refund, including after
 *    the lesson start time, because "teacher no-show" is by definition a thing
 *    you only discover once the lesson should have begun,
 *  - a student's LATE reschedule is refused outright rather than silently
 *    forfeiting the payment and moving the lesson. Taking a student's money by
 *    surprise is worse than making them choose.
 *
 * Nothing here touches the database. The cancel action turns the outcome into
 * rows: a compensating ledger entry for the refund, a released hold, and a
 * cancelled booking and lesson session.
 */

export type BookingActor = "student" | "teacher" | "admin";
export type BookingChangeIntent = "cancel" | "reschedule";

export type BookingStatusValue =
  | "pending"
  | "confirmed"
  | "cancelled"
  | "completed"
  | "no_show"
  | "refunded";

export type PolicyReason =
  | "free_window"
  | "late_forfeit"
  | "late_waived"
  | "provider_cancelled"
  | "already_started"
  | "not_cancellable";

export type PolicyInput = {
  now: Date;
  startsAt: Date;
  actor: BookingActor;
  intent: BookingChangeIntent;
  status: BookingStatusValue;
  /** bookings.amount_minor. Minor units. */
  amountMinor: number;
  /** bookings.fee_waived. */
  feeWaived: boolean;
  /** Defaults to FREE_WINDOW_HOURS. Present only so a test can pin it. */
  freeWindowHours?: number;
};

export type PolicyOutcome = {
  allowed: boolean;
  intent: BookingChangeIntent;
  reason: PolicyReason;
  /** Fractional hours. Negative once the lesson has started. */
  hoursUntilStart: number;
  withinFreeWindow: boolean;
  /** Minor units owed back to the student. */
  refundMinor: number;
  /** Minor units kept. Always amountMinor - refundMinor. */
  forfeitMinor: number;
  /** 20% of the forfeit. */
  forfeitCommissionMinor: number;
  /** forfeitMinor - forfeitCommissionMinor. */
  forfeitTeacherNetMinor: number;
  /** True when a teacher or admin could still let this through for free. */
  waivable: boolean;
  /** Reader-facing. Sentence case, no em dashes, no red-alarm language. */
  message: string;
};

/** 24. The locked free window. */
export const FREE_WINDOW_HOURS: number = 24;

const MS_PER_HOUR = 3_600_000;

function isRealDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

/** Fractional hours from `now` until `startsAt`. Negative once it has passed. */
export function hoursUntil(now: Date, startsAt: Date): number {
  if (!isRealDate(now) || !isRealDate(startsAt)) return 0;
  return (startsAt.getTime() - now.getTime()) / MS_PER_HOUR;
}

/** A whole number of hours for copy, so "23.6 hours" never reaches a reader. */
function roundedHours(hours: number): number {
  return Math.max(0, Math.round(hours));
}

/** A database column read defensively: never negative, never fractional. */
function safeMinor(amountMinor: number): number {
  const value = Number(amountMinor);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

export function evaluateBookingChange(input: PolicyInput): PolicyOutcome {
  const intent: BookingChangeIntent = input.intent === "reschedule" ? "reschedule" : "cancel";
  const verb = intent === "cancel" ? "cancelled" : "moved";

  const amountMinor = safeMinor(input.amountMinor);
  const hoursUntilStart = hoursUntil(input.now, input.startsAt);

  const rawWindow = Number(input.freeWindowHours);
  const freeWindowHours =
    Number.isFinite(rawWindow) && rawWindow >= 0 ? rawWindow : FREE_WINDOW_HOURS;
  const withinFreeWindow = hoursUntilStart >= freeWindowHours;
  const windowLabel = `${roundedHours(freeWindowHours)} hours`;

  /*
   * Every branch below states its refund, and the forfeit follows from it by
   * subtraction. Keeping that in one place is what guarantees the invariant the
   * ledger relies on and nothing in the database enforces:
   *   refund + forfeit = amount, and commission + teacher net = forfeit.
   *
   * The 20/80 split of a forfeit goes through splitCommission rather than
   * repeating the percentage, so a forfeited lesson is divided by exactly the
   * same arithmetic as a paid one. Net is by subtraction there, never a second
   * rounding, so no combination of values leaves a stray cent unaccounted for.
   */
  const decide = (
    allowed: boolean,
    reason: PolicyReason,
    refundMinor: number,
    waivable: boolean,
    message: string,
  ): PolicyOutcome => {
    const refund = Math.min(Math.max(0, Math.round(refundMinor)), amountMinor);
    const forfeitMinor = amountMinor - refund;
    const split = splitCommission(forfeitMinor);
    return {
      allowed,
      intent,
      reason,
      hoursUntilStart,
      withinFreeWindow,
      refundMinor: refund,
      forfeitMinor,
      forfeitCommissionMinor: split.commissionMinor,
      forfeitTeacherNetMinor: split.netMinor,
      waivable,
      message,
    };
  };

  /* A booking that is not confirmed has nothing to cancel: it was never paid
     for, it is already cancelled, or the lesson is behind us and settled. */
  if (input.status !== "confirmed") {
    return decide(
      false,
      "not_cancellable",
      0,
      false,
      `Only a confirmed booking can be ${verb}. This one is ${input.status.replace("_", " ")}.`,
    );
  }

  /*
   * Checked before the already-started test on purpose. The locked rule is that
   * a teacher no-show is a full refund, and a no-show is something the student
   * only knows once the lesson should have started, so a teacher or an admin
   * has to be able to close it out afterwards.
   */
  if (input.actor === "teacher" || input.actor === "admin") {
    return decide(
      true,
      "provider_cancelled",
      amountMinor,
      false,
      intent === "cancel"
        ? "This lesson can be cancelled and the student is refunded in full."
        : "This lesson can be moved. The student keeps everything they paid.",
    );
  }

  /* Not waivable: waiving the late fee would not change this answer, because
     the branch above it catches a started lesson whether the fee is waived or
     not. A teacher or an admin can still close it out through their own path,
     which is what the message points at. */
  if (hoursUntilStart <= 0) {
    return decide(
      false,
      "already_started",
      0,
      false,
      `This lesson has already started, so it cannot be ${verb} here. Message your teacher and we will help sort it out.`,
    );
  }

  if (withinFreeWindow) {
    return decide(
      true,
      "free_window",
      amountMinor,
      false,
      intent === "cancel"
        ? `This lesson is more than ${windowLabel} away, so you can cancel it for free and we refund the full amount.`
        : `This lesson is more than ${windowLabel} away, so you can move it for free.`,
    );
  }

  /* The teacher has already said the late change is fine, so it behaves
     exactly like a cancellation inside the free window. */
  if (input.feeWaived) {
    return decide(
      true,
      "late_waived",
      amountMinor,
      false,
      intent === "cancel"
        ? "Your teacher has waived the late change fee, so cancelling is free and we refund the full amount."
        : "Your teacher has waived the late change fee, so you can move this lesson.",
    );
  }

  if (intent === "reschedule") {
    /* Refused rather than allowed-and-charged. Moving the lesson would keep
       the forfeit and give them a new time, which is the one outcome nobody
       asks for. Cancelling is still open, and so is asking for a waiver. */
    return decide(
      false,
      "late_forfeit",
      0,
      true,
      `This lesson starts in under ${windowLabel}, so it can no longer be moved. You can cancel it, which forfeits the payment, or ask your teacher to waive the late change fee.`,
    );
  }

  return decide(
    true,
    "late_forfeit",
    0,
    true,
    `This lesson starts in under ${windowLabel}, so cancelling now forfeits the payment. Your teacher can waive that if you ask them.`,
  );
}
