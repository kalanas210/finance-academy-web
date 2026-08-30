import "server-only";

import { and, asc, desc, eq, isNotNull, lte, ne, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import type { AuthUser } from "@/lib/auth";
import { offeredSlot } from "@/lib/booking/checkout";
import { liveHoldsForOffer } from "@/lib/booking/holds";
import type { Slot } from "@/lib/booking/slots";
import { chatConsentRefusal, type ChatRefusal } from "@/lib/chat/access";
import { notifyOffer } from "@/lib/chat/notify";
import { notifyOfferEvent } from "@/lib/chat/notifications";
import { dbConfigured, requireDb, type DbOrTx } from "@/lib/db";
import {
  bookings,
  conversations,
  customRequests,
  gigs,
  offers,
  teacherProfiles,
} from "@/lib/db/schema";
import { formatMinor, MAX_AMOUNT_MINOR, splitCommission } from "@/lib/money";
import type { Currency } from "@/lib/regions";
import { bookableGig, isUuid } from "@/lib/teacher-queries";

/**
 * Custom offers: the lifecycle, the rules, and every write to `offers`.
 *
 * An offer is a teacher saying "here are five concrete lessons, at these exact
 * times, for this exact total". It is not a quote and not a message: accepting
 * one reserves the teacher's calendar and takes money, so everything about it
 * is derived and re-checked on the server.
 *
 * ── The lifecycle ────────────────────────────────────────────────────────────
 *
 *                  teacher sends            student accepts + PAYS
 *    (no offer) ──────────────▶ sent ──────────────────────────────▶ accepted
 *                                │
 *                                ├── student declines ─────────────▶ declined
 *                                ├── teacher withdraws ────────────▶ withdrawn
 *                                └── expiresAt passes (sweep) ─────▶ expired
 *
 * `sent` is the only live state, and there is at most one of them per
 * conversation: sending a new offer withdraws any existing one in the same
 * transaction, so a student is never looking at two live plans and wondering
 * which the teacher meant.
 *
 * ── Accepted is written by the payment handler, not by the accept click ──────
 *
 * Nothing in this file ever writes `accepted`. Accepting reserves slots and
 * starts a provider intent; if the student closes the tab, the holds lapse in
 * fifteen minutes and the offer is still `sent`, which is correct, because
 * nothing was bought. The transition to `accepted` belongs to
 * `fulfilOfferPayment`, beside the bookings it creates, for the same reason S4
 * moved booking creation behind the webhook: a state that says money changed
 * hands must be written by the code that saw the money.
 *
 * ── Ownership is always re-read ──────────────────────────────────────────────
 *
 * Every function here loads the offer, its conversation and the teacher's
 * profile from the database and decides from those rows who the caller is. A
 * form field naming an offer is a suggestion from a browser, and the teacher id
 * on it is a suggestion about somebody else's calendar.
 */

/* ────────────────────────────────────────────────────────────────────────────
   Constants
   ──────────────────────────────────────────────────────────────────────────── */

export const MIN_OFFER_SESSIONS = 1;

/**
 * The most sessions one offer may carry.
 *
 * This is the real guard on a teacher proposing five hundred lessons, and it is
 * why `MAX_LIVE_HOLDS_PER_STUDENT` can count checkouts rather than rows: one
 * accepted offer is one act of reserving a calendar, however many sessions the
 * teacher put in it, and this constant is what bounds how many that can be.
 */
export const MAX_OFFER_SESSIONS = 12;

export const DEFAULT_OFFER_EXPIRY_DAYS = 7;
export const MAX_OFFER_EXPIRY_DAYS = 30;

/** Below this an offer is not a lesson, above it the slot engine is not asked. */
const MIN_DURATION_MINUTES = 15;
const MAX_DURATION_MINUTES = 480;

const MS_PER_DAY = 86_400_000;

export type OfferStatus = "sent" | "accepted" | "declined" | "expired" | "withdrawn";

/**
 * The wording for prose: an email subject, an audit detail, a sentence.
 *
 * `src/components/chat/offer-status-pill.tsx` keeps its own copy of these for
 * the pill, exactly as the three existing status pills do, because that file is
 * a client component and this one is `server-only`. Two short maps that say the
 * same five words are cheaper than dragging the database into a browser bundle.
 */
export const OFFER_STATUS_LABELS: Record<OfferStatus, string> = {
  sent: "Waiting for an answer",
  accepted: "Accepted",
  declined: "Declined",
  expired: "Expired",
  withdrawn: "Taken back",
};

/* ────────────────────────────────────────────────────────────────────────────
   Pure helpers
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * One total, split across N sessions, summing back to exactly the total.
 *
 * The remainder lands on the FIRST session rather than being spread or rounded
 * away, so the N amounts add up to `totalMinor` to the cent. That matters twice
 * over: `fulfilPayment` compares each hold's amount to the provider's captured
 * figure for equality, and `fulfilOfferPayment` refuses to create anything at
 * all unless the siblings sum to what was actually charged. A split that lost a
 * cent would reject a payment that really happened.
 *
 * Commission is then `splitCommission(share)` per session and never a second
 * division of the total, keeping S4's rule that net is gross minus commission
 * and the three always reconcile.
 */
export function splitTotal(totalMinor: number, sessions: number): number[] {
  if (sessions <= 0) return [];

  const base = Math.floor(totalMinor / sessions);
  const shares = Array.from({ length: sessions }, () => base);
  shares[0] += totalMinor - base * sessions;
  return shares;
}

/** The per-session gross and commission, in the order the sessions run. */
export function offerSessionAmounts(
  totalMinor: number,
  sessions: number,
): { amountMinor: number; commissionMinor: number }[] {
  return splitTotal(totalMinor, sessions).map((amountMinor) => ({
    amountMinor,
    commissionMinor: splitCommission(amountMinor).commissionMinor,
  }));
}

/* ────────────────────────────────────────────────────────────────────────────
   Reads
   ──────────────────────────────────────────────────────────────────────────── */

/** The conversation, its teacher and the teacher's own account, in one read. */
async function conversationContext(db: DbOrTx, conversationId: string) {
  const [row] = await db
    .select({
      id: conversations.id,
      studentId: conversations.studentId,
      teacherProfileId: conversations.teacherProfileId,
      customRequestId: conversations.customRequestId,
      teacherUserId: teacherProfiles.userId,
      teacherStatus: teacherProfiles.status,
      teacherTimezone: teacherProfiles.timezone,
      teacherName: teacherProfiles.displayName,
      teacherSlug: teacherProfiles.slug,
    })
    .from(conversations)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, conversations.teacherProfileId))
    .where(eq(conversations.id, conversationId))
    .limit(1);

  return row ?? null;
}

/**
 * Which clock this thread's times are written and read in.
 *
 * The newest non-cancelled booking's stored zone if there is one, because that
 * is the zone the student was quoted in and the zone their receipts already
 * use, and the teacher's own zone otherwise. Never the server's and never the
 * browser's: the line under a proposed time names the zone, and it has to name
 * the same one on both screens.
 */
async function threadTimezone(
  db: DbOrTx,
  studentId: string,
  teacherProfileId: string,
  fallback: string,
): Promise<string> {
  const [row] = await db
    .select({ timezone: bookings.timezone })
    .from(bookings)
    .where(
      and(
        eq(bookings.studentId, studentId),
        eq(bookings.teacherProfileId, teacherProfileId),
        ne(bookings.status, "cancelled"),
      ),
    )
    .orderBy(desc(bookings.startsAt))
    .limit(1);

  return row?.timezone || fallback;
}

/**
 * The currency an offer in this conversation is priced in.
 *
 * Frozen at creation and never converted, which is the locked rule. A teacher
 * composing an offer cannot resolve the student's region from their own
 * request, so the currency is carried forward from something the student
 * already did:
 *
 *   1. the custom request's `budgetCurrency`, which is stamped from the
 *      student's active region even when they give no budget amount;
 *   2. otherwise the newest non-cancelled booking this pair already has;
 *   3. otherwise USD, and the composer says so plainly.
 *
 * At accept time `startOfferCheckout` compares this against the currency of the
 * student's region on their own request and refuses a mismatch by name rather
 * than reaching for an exchange rate.
 */
export async function offerCurrencyFor(conversationId: string): Promise<Currency> {
  const db = requireDb();

  const [conversation] = await db
    .select({
      studentId: conversations.studentId,
      teacherProfileId: conversations.teacherProfileId,
      customRequestId: conversations.customRequestId,
    })
    .from(conversations)
    .where(eq(conversations.id, conversationId))
    .limit(1);

  if (!conversation) return "USD";

  if (conversation.customRequestId) {
    const [request] = await db
      .select({ currency: customRequests.budgetCurrency })
      .from(customRequests)
      .where(eq(customRequests.id, conversation.customRequestId))
      .limit(1);

    if (request?.currency) return request.currency;
  }

  const [booking] = await db
    .select({ currency: bookings.currency })
    .from(bookings)
    .where(
      and(
        eq(bookings.studentId, conversation.studentId),
        eq(bookings.teacherProfileId, conversation.teacherProfileId),
        ne(bookings.status, "cancelled"),
        isNotNull(bookings.currency),
      ),
    )
    .orderBy(desc(bookings.startsAt))
    .limit(1);

  return booking?.currency ?? "USD";
}

export type OfferComposerContext = {
  conversationId: string;
  teacherProfileId: string;
  teacherTimezone: string;
  /** The zone the proposed times are written and read in. See `threadTimezone`. */
  studentTimezone: string;
  currency: Currency;
  /** This teacher's live one-to-one gigs. An offer must name one; see below. */
  gigs: { id: string; title: string; durationMinutes: number }[];
  prefill: { sessionsCount?: number; durationMinutes?: number; subject?: string };
};

/**
 * Everything the offer composer needs, resolved on the server for the teacher
 * who is actually looking at the thread.
 *
 * Returns null when the caller is not this conversation's teacher, so the
 * composer cannot be rendered for anybody else. The thread page hands the
 * result straight to `<OfferComposer>`.
 */
export async function offerComposerContext(
  conversationId: string,
  user: Pick<AuthUser, "id">,
): Promise<OfferComposerContext | null> {
  if (!dbConfigured() || !isUuid(conversationId)) return null;

  const db = requireDb();
  const conversation = await conversationContext(db, conversationId);
  if (!conversation || conversation.teacherUserId !== user.id) return null;

  const liveGigs = await db
    .select({ id: gigs.id, title: gigs.title, durationMinutes: gigs.durationMinutes })
    .from(gigs)
    .where(
      and(
        eq(gigs.teacherProfileId, conversation.teacherProfileId),
        eq(gigs.status, "live"),
        /* Group seats are S7. An offer naming a group gig could not produce a
           hold today, so the composer never offers one. */
        eq(gigs.type, "one_on_one"),
      ),
    )
    .orderBy(asc(gigs.title));

  const studentTimezone = await threadTimezone(
    db,
    conversation.studentId,
    conversation.teacherProfileId,
    conversation.teacherTimezone,
  );

  const prefill: OfferComposerContext["prefill"] = {};

  if (conversation.customRequestId) {
    const [request] = await db
      .select({
        subject: customRequests.subject,
        sessionsPerWeek: customRequests.sessionsPerWeek,
      })
      .from(customRequests)
      .where(eq(customRequests.id, conversation.customRequestId))
      .limit(1);

    if (request) {
      prefill.subject = request.subject;
      /* A request for "two sessions a week" is a rhythm, not a plan length.
         Four weeks of it is a reasonable opening draft and the teacher edits
         it; guessing higher would push past MAX_OFFER_SESSIONS unasked. */
      if (request.sessionsPerWeek && request.sessionsPerWeek > 0) {
        prefill.sessionsCount = Math.min(request.sessionsPerWeek * 4, MAX_OFFER_SESSIONS);
      }
    }
  }

  if (liveGigs.length > 0) prefill.durationMinutes = liveGigs[0].durationMinutes;

  return {
    conversationId,
    teacherProfileId: conversation.teacherProfileId,
    teacherTimezone: conversation.teacherTimezone,
    studentTimezone,
    currency: await offerCurrencyFor(conversationId),
    gigs: liveGigs,
    prefill,
  };
}

export type OfferPreview = {
  id: string;
  conversationId: string;
  status: OfferStatus;
  sessionsCount: number;
  durationMinutes: number;
  /** ISO UTC, chronological. */
  proposedTimes: string[];
  totalMinor: number;
  currency: Currency;
  totalLabel: string;
  perSessionLabel: string;
  expiresAt: string | null;
  /** The zone the times are rendered in. */
  timezone: string;
  teacherName: string;
  teacherSlug: string;
  teacherTimezone: string;
  gigTitle: string | null;
  gigDurationMinutes: number | null;
};

/**
 * One offer as the student's own checkout page reads it.
 *
 * Scoped to the student of the conversation and nobody else, admins included:
 * this page's whole purpose is to spend money, and there is no case for anyone
 * else standing on it. Returns null rather than a refusal so the page can 404,
 * which says nothing about whether the offer exists.
 */
export async function offerPreviewForStudent(
  offerId: string,
  studentId: string,
): Promise<OfferPreview | null> {
  if (!dbConfigured() || !isUuid(offerId)) return null;

  const db = requireDb();

  const [row] = await db
    .select({
      offer: offers,
      studentId: conversations.studentId,
      teacherName: teacherProfiles.displayName,
      teacherSlug: teacherProfiles.slug,
      teacherTimezone: teacherProfiles.timezone,
      teacherProfileId: teacherProfiles.id,
    })
    .from(offers)
    .innerJoin(conversations, eq(conversations.id, offers.conversationId))
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, offers.teacherProfileId))
    .where(eq(offers.id, offerId))
    .limit(1);

  if (!row || row.studentId !== studentId) return null;

  const times = [...(row.offer.proposedTimes ?? [])].sort(
    (a, b) => Date.parse(a) - Date.parse(b),
  );

  /* The gig is read through `bookableGig` rather than by id, so a gig that has
     been paused or a teacher who has been taken down since the offer was sent
     reads as "missing" here exactly as it will at accept time. */
  const bookable = row.offer.gigId ? await bookableGig(row.offer.gigId) : null;

  return {
    id: row.offer.id,
    conversationId: row.offer.conversationId,
    status: row.offer.status,
    sessionsCount: row.offer.sessionsCount,
    durationMinutes: row.offer.durationMinutes,
    proposedTimes: times,
    totalMinor: row.offer.totalMinor,
    currency: row.offer.currency,
    totalLabel: formatMinor(row.offer.totalMinor, row.offer.currency),
    perSessionLabel: formatMinor(
      splitTotal(row.offer.totalMinor, row.offer.sessionsCount)[0] ?? row.offer.totalMinor,
      row.offer.currency,
    ),
    expiresAt: row.offer.expiresAt ? row.offer.expiresAt.toISOString() : null,
    timezone: await threadTimezone(
      db,
      row.studentId,
      row.teacherProfileId,
      row.teacherTimezone,
    ),
    teacherName: row.teacherName,
    teacherSlug: row.teacherSlug,
    teacherTimezone: row.teacherTimezone,
    gigTitle: bookable?.gig.title ?? null,
    gigDurationMinutes: bookable?.gig.durationMinutes ?? null,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   Proposed times
   ──────────────────────────────────────────────────────────────────────────── */

export type ProposedTimeRejection = {
  iso: string;
  reason: "not_offered" | "past" | "malformed";
};

/**
 * Which of these instants the teacher actually offers.
 *
 * The question asked is "does this teacher offer this instant", never "is it
 * free right now", and that distinction is the whole reason `offeredSlot`
 * exists: it re-runs the slot engine with `busy: []`, so occupancy is left to
 * `takeHold`'s unique index, which answers it in one statement instead of in a
 * check followed by a write. Asking the wrong question here would make the
 * student's own in-flight hold look like somebody else's reservation, and would
 * hide a time from a teacher for fifteen minutes because a stranger opened a
 * card form on it.
 *
 * Called twice in the offer's life: when the teacher drafts the times, and
 * again for every one of them when the student accepts. Both callers get the
 * same answer from the same function, so an offer cannot be composed against
 * one grid and paid for against another.
 *
 * `accepted` carries the ENGINE's own ISO string rather than the caller's, so
 * the instant that reaches `takeHold` is the instant the grid produced. A
 * browser may send "…T05:00Z" for what the engine calls "…T05:00:00.000Z"; they
 * are the same moment, and only one of them should end up in a database column.
 *
 * The cost is one slot generation per time, which is why `MAX_OFFER_SESSIONS`
 * is twelve and why duplicates are collapsed before the loop.
 */
export async function validateProposedTimes(input: {
  teacherProfileId: string;
  durationMinutes: number;
  studentTimezone: string;
  times: string[];
  now?: Date;
}): Promise<{ accepted: string[]; rejected: ProposedTimeRejection[] }> {
  const result = await offeredSlotsFor(input);
  return { accepted: result.slots.map((slot) => slot.start), rejected: result.rejected };
}

/**
 * The same check, keeping the engine's own slot objects.
 *
 * `startOfferCheckout` needs the END instant of every session, and it must be
 * the one the engine produced rather than "start plus duration minutes": adding
 * minutes to a Date crosses a daylight saving change wrong, which is the same
 * reason `offeredSlot` returns a slot instead of a boolean. `validateProposedTimes`
 * above is the narrower answer built on this one, so the composer and the accept
 * path still run exactly one implementation between them.
 */
export async function offeredSlotsFor(input: {
  teacherProfileId: string;
  durationMinutes: number;
  studentTimezone: string;
  times: string[];
  now?: Date;
}): Promise<{ slots: Slot[]; rejected: ProposedTimeRejection[] }> {
  const now = input.now ?? new Date();
  const accepted: Slot[] = [];
  const rejected: ProposedTimeRejection[] = [];

  /* Two rows of the composer set to the same instant would otherwise become two
     holds on one slot, and the second would be refused as taken by the first. */
  const seen = new Set<number>();

  for (const iso of input.times) {
    const at = Date.parse(iso);

    if (Number.isNaN(at)) {
      rejected.push({ iso, reason: "malformed" });
      continue;
    }

    if (at <= now.getTime()) {
      /* Told apart from `not_offered` only so the teacher reads a sentence that
         matches what they did. The engine would refuse a past instant anyway. */
      rejected.push({ iso, reason: "past" });
      continue;
    }

    if (seen.has(at)) {
      rejected.push({ iso, reason: "not_offered" });
      continue;
    }
    seen.add(at);

    const slot = await offeredSlot({
      teacherProfileId: input.teacherProfileId,
      studentTimezone: input.studentTimezone,
      durationMinutes: input.durationMinutes,
      startISO: iso,
      now,
    });

    if (!slot) {
      rejected.push({ iso, reason: "not_offered" });
      continue;
    }

    accepted.push(slot);
  }

  accepted.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  return { slots: accepted, rejected };
}

/* ────────────────────────────────────────────────────────────────────────────
   Writes
   ──────────────────────────────────────────────────────────────────────────── */

function refuse(
  error: ChatRefusal["error"],
  message: string,
  httpStatus: number,
  fieldErrors?: Record<string, string>,
): { ok: false; refusal: ChatRefusal; fieldErrors?: Record<string, string> } {
  return {
    ok: false,
    refusal: { error, message, httpStatus },
    ...(fieldErrors ? { fieldErrors } : {}),
  };
}

/**
 * Puts a custom request back to `open` when nothing live is pointing at it.
 *
 * A request that still reads "offered" after its only offer expired tells both
 * sides there is something waiting for them when there is not. Run inside the
 * same transaction as the state change that made it true.
 */
async function releaseCustomRequest(
  tx: DbOrTx,
  conversationId: string,
  customRequestId: string | null,
): Promise<void> {
  if (!customRequestId) return;

  const live = await tx
    .select({ id: offers.id })
    .from(offers)
    .where(and(eq(offers.conversationId, conversationId), eq(offers.status, "sent")))
    .limit(1);

  if (live.length > 0) return;

  await tx
    .update(customRequests)
    .set({ status: "open", updatedAt: new Date() })
    .where(and(eq(customRequests.id, customRequestId), eq(customRequests.status, "offered")));
}

export type SendOfferInput = {
  /** The teacher. Ownership is re-read from the database regardless. */
  user: Pick<AuthUser, "id" | "status" | "consentStatus">;
  conversationId: string;
  /** REQUIRED. `booking_holds.gig_id` is not null, so an offer needs a lesson. */
  gigId: string;
  sessionsCount: number;
  durationMinutes: number;
  /** ISO UTC, one per session. */
  proposedTimes: string[];
  totalMinor: number;
  expiresAt: Date;
  now?: Date;
};

export type SendOfferResult =
  | { ok: true; offerId: string }
  | { ok: false; refusal: ChatRefusal; fieldErrors?: Record<string, string> };

export async function sendOffer(input: SendOfferInput): Promise<SendOfferResult> {
  const now = input.now ?? new Date();

  /* The consent gate, the same one checkout and lesson joining ask. A teacher
     is an adult, so this is really the suspension check doing the work, but
     asking the same question in the same way everywhere is what stops a fourth
     definition of "may this account act" appearing. */
  const consent = chatConsentRefusal(input.user);
  if (consent) return { ok: false, refusal: consent };

  if (!dbConfigured()) {
    return refuse(
      "database_unavailable",
      "Offers are temporarily unavailable. Please try again in a few minutes.",
      503,
    );
  }

  if (!isUuid(input.conversationId)) {
    return refuse("bad_request", "That conversation could not be found.", 400);
  }

  const db = requireDb();
  const conversation = await conversationContext(db, input.conversationId);

  /* Not a participant reads as "not found", so a teacher probing conversation
     ids learns nothing about which ones exist. */
  if (!conversation || conversation.teacherUserId !== input.user.id) {
    return refuse("not_a_participant", "That conversation could not be found.", 404);
  }

  if (conversation.teacherStatus !== "approved") {
    return refuse(
      "no_relationship",
      "Your teaching profile is not approved yet, so you cannot send a plan.",
      403,
    );
  }

  /* ── The numbers, before anything is written ─────────────────────────── */

  const fieldErrors: Record<string, string> = {};

  const sessionsCount = Math.trunc(input.sessionsCount);
  if (
    !Number.isFinite(sessionsCount) ||
    sessionsCount < MIN_OFFER_SESSIONS ||
    sessionsCount > MAX_OFFER_SESSIONS
  ) {
    fieldErrors.sessionsCount = `Choose between ${MIN_OFFER_SESSIONS} and ${MAX_OFFER_SESSIONS} sessions.`;
  }

  const durationMinutes = Math.trunc(input.durationMinutes);
  if (
    !Number.isFinite(durationMinutes) ||
    durationMinutes < MIN_DURATION_MINUTES ||
    durationMinutes > MAX_DURATION_MINUTES
  ) {
    fieldErrors.durationMinutes = `A session runs between ${MIN_DURATION_MINUTES} and ${MAX_DURATION_MINUTES} minutes.`;
  }

  const totalMinor = Math.round(input.totalMinor);
  if (!Number.isFinite(totalMinor) || totalMinor < 0 || totalMinor > MAX_AMOUNT_MINOR) {
    fieldErrors.total = "That total is not a price a payment can carry.";
  }

  const expiresAt = input.expiresAt;
  if (!(expiresAt instanceof Date) || Number.isNaN(expiresAt.getTime())) {
    fieldErrors.expiresAt = "Choose when this plan should stop being available.";
  } else if (expiresAt.getTime() <= now.getTime()) {
    fieldErrors.expiresAt = "The expiry has to be in the future.";
  } else if (expiresAt.getTime() > now.getTime() + MAX_OFFER_EXPIRY_DAYS * MS_PER_DAY) {
    fieldErrors.expiresAt = `A plan can stay open for at most ${MAX_OFFER_EXPIRY_DAYS} days.`;
  }

  if (Object.keys(fieldErrors).length > 0) {
    return refuse("bad_request", "Please check the plan and try again.", 400, fieldErrors);
  }

  /* ── The gig ─────────────────────────────────────────────────────────── */

  /* `bookableGig` is the single definition of a gig a student may check out:
     the gig is live AND its teacher is approved and live. Reusing it here means
     an offer can never be composed against a lesson that would 404 the moment
     the student tried to pay for it. */
  const bookable = await bookableGig(input.gigId);

  if (!bookable || bookable.teacher.id !== conversation.teacherProfileId) {
    return refuse("bad_request", "Choose one of your published lessons for this plan.", 400, {
      gigId: "Choose one of your published lessons.",
    });
  }

  if (bookable.gig.type !== "one_on_one") {
    return refuse("bad_request", "Group classes cannot be offered as a custom plan yet.", 400, {
      gigId: "Group classes cannot be offered as a custom plan yet.",
    });
  }

  /* ── The times ───────────────────────────────────────────────────────── */

  if (input.proposedTimes.length !== sessionsCount) {
    return refuse("bad_request", "Give one date and time for each session.", 400, {
      proposedTimes: "Give one date and time for each session.",
    });
  }

  const studentTimezone = await threadTimezone(
    db,
    conversation.studentId,
    conversation.teacherProfileId,
    conversation.teacherTimezone,
  );

  const times = await validateProposedTimes({
    teacherProfileId: conversation.teacherProfileId,
    durationMinutes,
    studentTimezone,
    times: input.proposedTimes,
    now,
  });

  if (times.rejected.length > 0 || times.accepted.length !== sessionsCount) {
    /* Refused whole rather than in part. A plan with four of its five times
       quietly dropped is a different plan from the one the teacher wrote, and
       the student would be the one to find out. */
    return refuse(
      "bad_request",
      times.rejected.some((row) => row.reason === "past")
        ? "One of those times has already passed. Please pick times in the future."
        : "One of those times is not on your calendar any more. Please pick times you are still offering.",
      409,
      { proposedTimes: "Pick times you are still offering." },
    );
  }

  const currency = await offerCurrencyFor(input.conversationId);

  /* ── The write ───────────────────────────────────────────────────────── */

  const offerId = await db.transaction(async (tx) => {
    /* One live offer per conversation. Withdrawing the previous one here, in
       the same transaction, means a student is never shown two plans and left
       to guess which their teacher meant. */
    await tx
      .update(offers)
      .set({ status: "withdrawn", respondedAt: now, updatedAt: now })
      .where(and(eq(offers.conversationId, input.conversationId), eq(offers.status, "sent")));

    const [row] = await tx
      .insert(offers)
      .values({
        conversationId: input.conversationId,
        customRequestId: conversation.customRequestId,
        teacherProfileId: conversation.teacherProfileId,
        gigId: bookable.gig.id,
        sessionsCount,
        durationMinutes,
        proposedTimes: times.accepted,
        totalMinor,
        currency,
        status: "sent",
        expiresAt,
      })
      .returning({ id: offers.id });

    if (conversation.customRequestId) {
      await tx
        .update(customRequests)
        .set({ status: "offered", updatedAt: now })
        .where(
          and(
            eq(customRequests.id, conversation.customRequestId),
            eq(customRequests.status, "open"),
          ),
        );
    }

    /* Inside the transaction on purpose: Postgres holds a NOTIFY until COMMIT
       and discards it on rollback, so no live viewer can be told about an offer
       that does not exist. */
    await notifyOffer(tx, { conversationId: input.conversationId, offerId: row.id });

    return row.id;
  });

  await audit({
    actorId: input.user.id,
    action: "offer.sent",
    entityType: "offer",
    entityId: offerId,
    detail: {
      conversationId: input.conversationId,
      gigId: bookable.gig.id,
      sessionsCount,
      durationMinutes,
      totalMinor,
      currency,
      expiresAt: expiresAt.toISOString(),
    },
  });

  await notifyQuietly({ conversationId: input.conversationId, offerId, kind: "sent" });

  return { ok: true, offerId };
}

/**
 * The offer email, which must never be the reason a write appears to fail.
 *
 * The offer row is the fact; the email is a courtesy that a missing Resend key,
 * a slow API or a throttled recipient can all take away. Swallowing here keeps
 * a teacher from being told their plan was not sent when it plainly was.
 */
async function notifyQuietly(input: {
  conversationId: string;
  offerId: string;
  kind: "sent" | "accepted" | "declined" | "expired";
}): Promise<void> {
  try {
    await notifyOfferEvent(input);
  } catch (error) {
    console.error(`[offers] the ${input.kind} notification failed for ${input.offerId}:`, error);
  }
}

/**
 * What a withdraw or a decline can come back as.
 *
 * `payment_in_flight` is told apart from a plain failure so the reader gets a
 * sentence they can act on. "It may already have been answered" is the wrong
 * thing to say to a teacher whose student is on a card form right now: it
 * invites them to press the button again, and again.
 */
export type OfferResponseResult =
  | { ok: true; conversationId: string }
  | { ok: false; reason?: "payment_in_flight"; conversationId?: undefined };

/**
 * The teacher takes their plan back.
 *
 * Only from `sent`: an accepted plan has bookings behind it and is cancelled
 * through the booking flow, not by rewriting the offer it came from.
 */
export async function withdrawOffer(input: {
  user: Pick<AuthUser, "id">;
  offerId: string;
}): Promise<OfferResponseResult> {
  if (!dbConfigured() || !isUuid(input.offerId)) return { ok: false };

  const db = requireDb();

  const [row] = await db
    .select({
      offerId: offers.id,
      status: offers.status,
      conversationId: offers.conversationId,
      customRequestId: conversations.customRequestId,
      teacherUserId: teacherProfiles.userId,
    })
    .from(offers)
    .innerJoin(conversations, eq(conversations.id, offers.conversationId))
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, offers.teacherProfileId))
    .where(eq(offers.id, input.offerId))
    .limit(1);

  if (!row || row.teacherUserId !== input.user.id || row.status !== "sent") return { ok: false };

  /* Not while the student is paying for it. `startOfferCheckout` reserves N
     slots and starts one provider intent without moving the offer off `sent`,
     which is right (nothing is bought until the money arrives) but leaves a
     window where a teacher having second thoughts could take back a plan that
     is about to be charged. See `liveHoldsForOffer`. */
  if (await liveHoldsForOffer(db, input.offerId)) {
    return { ok: false, reason: "payment_in_flight" };
  }

  const now = new Date();

  const changed = await db.transaction(async (tx) => {
    const updated = await tx
      .update(offers)
      .set({ status: "withdrawn", respondedAt: now, updatedAt: now })
      .where(and(eq(offers.id, input.offerId), eq(offers.status, "sent")))
      .returning({ id: offers.id });

    if (updated.length === 0) return false;

    await releaseCustomRequest(tx, row.conversationId, row.customRequestId);
    await notifyOffer(tx, { conversationId: row.conversationId, offerId: input.offerId });
    return true;
  });

  if (!changed) return { ok: false };

  await audit({
    actorId: input.user.id,
    action: "offer.withdrawn",
    entityType: "offer",
    entityId: input.offerId,
    detail: { conversationId: row.conversationId },
  });

  /* No email. A teacher quietly replacing their own plan is not news the
     student needs in their inbox, and `sendOffer` has already sent one for
     whatever replaced it. */
  return { ok: true, conversationId: row.conversationId };
}

/**
 * The student says no. Terminal, and the teacher may simply send another.
 *
 * The conversation id comes back so the caller can refresh both thread paths
 * without a browser having to name one. Nothing in this file ever takes a
 * conversation id from a form.
 */
export async function declineOffer(input: {
  user: Pick<AuthUser, "id">;
  offerId: string;
}): Promise<OfferResponseResult> {
  if (!dbConfigured() || !isUuid(input.offerId)) return { ok: false };

  const db = requireDb();

  const [row] = await db
    .select({
      status: offers.status,
      conversationId: offers.conversationId,
      customRequestId: conversations.customRequestId,
      studentId: conversations.studentId,
    })
    .from(offers)
    .innerJoin(conversations, eq(conversations.id, offers.conversationId))
    .where(eq(offers.id, input.offerId))
    .limit(1);

  if (!row || row.studentId !== input.user.id || row.status !== "sent") return { ok: false };

  /* Same guard as `withdrawOffer`, and the same reason: a student with the
     checkout open in another tab has already reserved the times, and declining
     here would leave the thread saying "Declined" while the payment lands. */
  if (await liveHoldsForOffer(db, input.offerId)) {
    return { ok: false, reason: "payment_in_flight" };
  }

  const now = new Date();

  const changed = await db.transaction(async (tx) => {
    const updated = await tx
      .update(offers)
      .set({ status: "declined", respondedAt: now, updatedAt: now })
      .where(and(eq(offers.id, input.offerId), eq(offers.status, "sent")))
      .returning({ id: offers.id });

    if (updated.length === 0) return false;

    await releaseCustomRequest(tx, row.conversationId, row.customRequestId);
    await notifyOffer(tx, { conversationId: row.conversationId, offerId: input.offerId });
    return true;
  });

  if (!changed) return { ok: false };

  await audit({
    actorId: input.user.id,
    action: "offer.declined",
    entityType: "offer",
    entityId: input.offerId,
    detail: { conversationId: row.conversationId },
  });

  await notifyQuietly({
    conversationId: row.conversationId,
    offerId: input.offerId,
    kind: "declined",
  });

  return { ok: true, conversationId: row.conversationId };
}

/**
 * The expiry sweep.
 *
 * Runs every ten minutes from the in-process scheduler, and behind
 * `/api/cron/offers` for the deployment that runs more than one worker. Never
 * throws: a sweep that takes the server down is worse than a plan that stays
 * live an extra ten minutes.
 *
 * Every state change is conditional on the row still being `sent`, so two
 * schedulers racing produce one expiry and one no-op rather than two audit rows
 * saying different things about the same offer.
 *
 * Every audit call passes `request: "none"`. `audit()` defaults to reading
 * `headers()`, which throws outside a request scope and is swallowed by audit's
 * own catch, so the default would silently cost the row. S5 learned this the
 * hard way and every cron path in the repo now says it out loud.
 */
export async function expireDueOffers(now?: Date): Promise<{ expired: number }> {
  if (!dbConfigured()) return { expired: 0 };

  const at = now ?? new Date();
  let expired = 0;

  try {
    const db = requireDb();

    const due = await db
      .select({
        id: offers.id,
        conversationId: offers.conversationId,
        customRequestId: conversations.customRequestId,
      })
      .from(offers)
      .innerJoin(conversations, eq(conversations.id, offers.conversationId))
      .where(
        and(
          eq(offers.status, "sent"),
          isNotNull(offers.expiresAt),
          lte(offers.expiresAt, at),
        ),
      )
      /* A bounded sweep. If a backlog ever built up, the next run ten minutes
         later takes the next batch rather than one run holding a transaction
         open across thousands of rows. */
      .limit(200);

    for (const row of due) {
      try {
        /* Skipped, not expired, while a student is mid-checkout on it. The sweep
           runs every ten minutes and holds last fifteen, so a plan accepted at
           17:58 and expiring at 18:00 is left alone until either the payment
           lands or the holds lapse. Expiring it here would be the sweep racing
           a card form, and the thread would show an inert "Expired" card for
           lessons that were bought. */
        if (await liveHoldsForOffer(db, row.id)) continue;

        const changed = await db.transaction(async (tx) => {
          const updated = await tx
            .update(offers)
            .set({ status: "expired", updatedAt: at })
            .where(and(eq(offers.id, row.id), eq(offers.status, "sent")))
            .returning({ id: offers.id });

          if (updated.length === 0) return false;

          await releaseCustomRequest(tx, row.conversationId, row.customRequestId);
          await notifyOffer(tx, { conversationId: row.conversationId, offerId: row.id });
          return true;
        });

        if (!changed) continue;
        expired += 1;

        await audit({
          actorId: null,
          action: "offer.expired",
          entityType: "offer",
          entityId: row.id,
          detail: { conversationId: row.conversationId },
          /* Mandatory here. See the note above. */
          request: "none",
        });

        await notifyQuietly({
          conversationId: row.conversationId,
          offerId: row.id,
          kind: "expired",
        });
      } catch (error) {
        /* One bad row must not stop the rest of the sweep. */
        console.error(`[offers] expiring ${row.id} failed:`, error);
      }
    }
  } catch (error) {
    console.error("[offers] the expiry sweep failed:", error);
  }

  return { expired };
}

/**
 * Marks an offer accepted once its payment has been fulfilled.
 *
 * Exported for `src/lib/booking/offer-fulfil.ts`, which is the ONLY caller.
 * Nothing a student clicks writes this state: accepting reserves slots and
 * starts an intent, and the money is what turns that into an acceptance.
 *
 * Idempotent by predicate, so a replayed webhook that recomputes the same work
 * finds nothing to change and says so instead of writing a second audit row.
 * The `sql` import is used here to keep the timestamp on the database's clock,
 * matching the rest of the fulfilment path.
 *
 * ── Why the predicate is "not already accepted" rather than "still sent" ──────
 *
 * Money that moved wins over a state something else set while it was moving. The
 * three writers above all refuse an offer with live holds against it, but
 * `claimHold` deliberately still honours a hold that lapsed and was never taken
 * over, so a student finishing a slow bank redirect twenty minutes later pays
 * for a plan the sweep may by then have marked `expired`, or the teacher
 * withdrawn. Guarding on `sent` would leave that plan's bookings created, its
 * lessons in both calendars, and its card in the thread reading "Expired" with
 * no acceptance email and the custom request reopened. So any state but
 * `accepted` may become `accepted` here, and only here: this function has
 * exactly one caller and it is the one that saw the payment.
 */
export async function markOfferAccepted(
  tx: DbOrTx,
  input: { offerId: string; conversationId: string; customRequestId: string | null; at: Date },
): Promise<boolean> {
  const updated = await tx
    .update(offers)
    .set({ status: "accepted", respondedAt: input.at, updatedAt: sql`now()` })
    .where(and(eq(offers.id, input.offerId), ne(offers.status, "accepted")))
    .returning({ id: offers.id });

  if (updated.length === 0) return false;

  if (input.customRequestId) {
    await tx
      .update(customRequests)
      .set({ status: "accepted", updatedAt: sql`now()` })
      .where(
        and(
          eq(customRequests.id, input.customRequestId),
          ne(customRequests.status, "accepted"),
        ),
      );
  }

  await notifyOffer(tx, { conversationId: input.conversationId, offerId: input.offerId });
  return true;
}
