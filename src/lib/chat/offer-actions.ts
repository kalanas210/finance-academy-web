"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { fromZonedTime } from "date-fns-tz";

import { isValidTimezone } from "@/lib/booking/timezones";
import { createCustomRequest } from "@/lib/chat/custom-requests";
import {
  declineOffer,
  DEFAULT_OFFER_EXPIRY_DAYS,
  MAX_OFFER_EXPIRY_DAYS,
  MAX_OFFER_SESSIONS,
  MIN_OFFER_SESSIONS,
  sendOffer,
  withdrawOffer,
} from "@/lib/chat/offers";
import { MAX_AMOUNT_MINOR, toMinor } from "@/lib/money";
import { getRegion } from "@/lib/region-server";
import { getCurrentUser } from "@/lib/session";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * Every write a person makes to a custom request or an offer.
 *
 * Four actions, one shape. `ActionState` is imported from
 * `src/lib/teacher-actions.ts` rather than redefined, exactly as
 * `booking-actions` imports it: three surfaces reading three subtly different
 * "did it work" types is how a form ends up showing nothing at all.
 *
 * ── What these do NOT decide ─────────────────────────────────────────────────
 *
 * Nothing here decides who may act. Each one reads the form, converts it into
 * the shapes the domain functions take, and hands the decision to
 * `createCustomRequest`, `sendOffer`, `withdrawOffer` or `declineOffer`, all of
 * which re-read the conversation, the offer and the teacher's profile from the
 * database. A `conversationId` or an `offerId` in a form body is a suggestion
 * from a browser and is never treated as a permission.
 *
 * The one form field used for something other than input is `conversationId` on
 * withdraw and decline, and it is used ONLY to revalidate the two thread paths
 * after a successful write. A wrong value there refreshes a page the caller
 * cannot see anyway.
 */

const MS_PER_DAY = 86_400_000;

/** Trimmed, capped, and "" when the field is missing or not a string. */
function field(form: FormData, name: string, max = 2_000): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** A positive integer, or null when the field is blank or nonsense. */
function integer(form: FormData, name: string): number | null {
  const raw = field(form, name, 20);
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : null;
}

/** A decimal the reader typed, e.g. "45" or "45.50". Null when blank. */
function decimal(form: FormData, name: string): number | null {
  const raw = field(form, name, 20).replace(/,/g, "");
  if (!raw) return null;
  const parsed = Number.parseFloat(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Refreshes both sides of a thread. The teacher and the student see one truth. */
function revalidateThread(conversationId: string): void {
  if (!conversationId) return;
  revalidatePath(`/account/messages/${conversationId}`);
  revalidatePath(`/teacher/messages/${conversationId}`);
}

/* ────────────────────────────────────────────────────────────────────────────
   The student asks
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * "Request a custom plan", from the public teacher profile.
 *
 * Creates the request, opens the conversation it authorises, posts an opening
 * message under the student's name, and sends them straight into the thread.
 * The consent gate lives in `createCustomRequest`, so a 13 to 15 account
 * without approved parental consent is refused here exactly as it is at
 * checkout and at the lesson door.
 */
export async function requestCustomPlanAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) {
    return {
      error:
        "Please sign in first, and we will bring you straight back to this teacher to send your request.",
    };
  }

  const teacherProfileId = field(form, "teacherProfileId", 64);
  if (!teacherProfileId) {
    return { error: "That teacher could not be found." };
  }

  /* The region is resolved HERE, on the student's own request, and nowhere
     else. It is what stamps `custom_requests.budget_currency`, which is how the
     student's currency reaches a teacher who cannot see their region. */
  const region = await getRegion();

  const result = await createCustomRequest({
    user,
    teacherProfileId,
    subject: field(form, "subject", 200),
    goals: field(form, "goals", 2_000) || null,
    preferredSchedule: field(form, "preferredSchedule", 600) || null,
    sessionsPerWeek: integer(form, "sessionsPerWeek"),
    budgetMajor: decimal(form, "budget"),
    region,
  });

  if (!result.ok) {
    return {
      error: result.refusal.message,
      ...(result.fieldErrors ? { fieldErrors: result.fieldErrors } : {}),
    };
  }

  revalidatePath("/account/messages");
  /* Outside any try/catch: `redirect` signals by throwing, and swallowing that
     would leave the reader sitting on the profile page wondering. */
  redirect(`/account/messages/${result.conversationId}`);
}

/* ────────────────────────────────────────────────────────────────────────────
   The teacher answers
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * The teacher's structured offer.
 *
 * The composer posts wall-clock times ("2026-09-03T17:30") plus the IANA zone
 * they were written in, and the conversion to instants happens HERE rather than
 * in the browser. Two reasons. A wall clock plus a zone is the only unambiguous
 * thing a date input can produce, and `fromZonedTime` is the one direction
 * date-fns-tz is used in anywhere in this repo (`src/lib/booking/slots.ts`
 * explains at length why the other direction is not). And doing it on the
 * server means the instants that reach the slot engine were built by the same
 * code that built the grid, rather than by whatever the device's clock thought.
 */
export async function sendOfferAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Please sign in again to send this plan." };

  const conversationId = field(form, "conversationId", 64);
  const gigId = field(form, "gigId", 64);

  if (!gigId) {
    return {
      error: "Please choose which of your lessons this plan is for.",
      fieldErrors: { gigId: "Choose one of your published lessons." },
    };
  }

  const sessionsCount = integer(form, "sessionsCount") ?? 0;
  const durationMinutes = integer(form, "durationMinutes") ?? 0;

  if (sessionsCount < MIN_OFFER_SESSIONS || sessionsCount > MAX_OFFER_SESSIONS) {
    return {
      error: "Please check how many sessions this plan has.",
      fieldErrors: {
        sessionsCount: `Choose between ${MIN_OFFER_SESSIONS} and ${MAX_OFFER_SESSIONS} sessions.`,
      },
    };
  }

  const totalMajor = decimal(form, "total");
  if (totalMajor == null || totalMajor < 0) {
    return {
      error: "Please give a total price for the whole plan.",
      fieldErrors: { total: "Give the total for the whole plan." },
    };
  }

  let totalMinor: number;
  try {
    totalMinor = toMinor(totalMajor);
  } catch {
    /* toMinor throws above int4 max, which one extra digit on a rupee figure
       reaches easily. Better here than inside a payment handler. */
    return {
      error: "That total is larger than a payment can carry.",
      fieldErrors: { total: `The most a plan can come to is ${MAX_AMOUNT_MINOR / 100}.` },
    };
  }

  const zone = field(form, "timezone", 80);
  if (!isValidTimezone(zone)) {
    return { error: "We could not work out which clock those times are on. Please try again." };
  }

  const wallClocks = form
    .getAll("times")
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .filter(Boolean);

  if (wallClocks.length !== sessionsCount) {
    return {
      error: "Please give a date and time for every session.",
      fieldErrors: { proposedTimes: "Give a date and time for every session." },
    };
  }

  const proposedTimes: string[] = [];
  for (const wall of wallClocks) {
    /* A `datetime-local` value is "yyyy-MM-ddTHH:mm" with no zone at all, so
       the seconds are added and the zone is applied explicitly. */
    const stamp = wall.length === 16 ? `${wall}:00` : wall;
    const instant = fromZonedTime(stamp, zone);

    if (Number.isNaN(instant.getTime())) {
      return {
        error: "One of those dates could not be read. Please check them and try again.",
        fieldErrors: { proposedTimes: "Check the dates and times." },
      };
    }

    proposedTimes.push(instant.toISOString());
  }

  const expiryDays = integer(form, "expiryDays") ?? DEFAULT_OFFER_EXPIRY_DAYS;
  const clampedDays = Math.min(Math.max(expiryDays, 1), MAX_OFFER_EXPIRY_DAYS);
  const expiresAt = new Date(Date.now() + clampedDays * MS_PER_DAY);

  const result = await sendOffer({
    user,
    conversationId,
    gigId,
    sessionsCount,
    durationMinutes,
    proposedTimes,
    totalMinor,
    expiresAt,
  });

  if (!result.ok) {
    return {
      error: result.refusal.message,
      ...(result.fieldErrors ? { fieldErrors: result.fieldErrors } : {}),
    };
  }

  revalidateThread(conversationId);
  return { ok: "Your plan has been sent." };
}

export async function withdrawOfferAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Please sign in again to change this plan." };

  const offerId = field(form, "offerId", 64);
  const result = await withdrawOffer({ user, offerId });

  if (!result.ok) {
    return {
      error:
        result.reason === "payment_in_flight"
          ? "Your student is part way through paying for this plan, so it cannot be taken back right now. Try again in a few minutes, or message them."
          : "That plan could not be taken back. It may already have been answered.",
    };
  }

  /* The conversation comes back from the write, not from the form. There is
     nothing here for a browser to name. */
  revalidateThread(result.conversationId ?? "");
  return { ok: "The plan has been taken back." };
}

/* ────────────────────────────────────────────────────────────────────────────
   The student answers
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Declining a plan.
 *
 * Not gated on consent, deliberately. Saying no to something is not an action
 * a parent needs to approve, and a student who cannot decline is left staring
 * at a live offer they do not want. Accepting is the direction that spends
 * money, and that one is gated.
 */
export async function declineOfferAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const user = await getCurrentUser();
  if (!user) return { error: "Please sign in again to answer this plan." };

  const offerId = field(form, "offerId", 64);
  const result = await declineOffer({ user, offerId });

  if (!result.ok) {
    return {
      error:
        result.reason === "payment_in_flight"
          ? "This plan has times held for it while a payment finishes, so it cannot be declined right now. If you did not mean to accept it, leave the checkout page and try again in a few minutes."
          : "That plan could not be declined. It may already have been answered.",
    };
  }

  revalidateThread(result.conversationId ?? "");
  return { ok: "Your teacher has been told this plan is not for you." };
}
