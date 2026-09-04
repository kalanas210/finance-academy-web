import "server-only";

import { and, desc, eq, ne, sql } from "drizzle-orm";

import type { AuthUser } from "@/lib/auth";
import { getDb, requireDb, type DbOrTx } from "@/lib/db";
import { bookings, conversations, customRequests, teacherProfiles } from "@/lib/db/schema";
import { canBook, isRestricted, isSuspended } from "@/lib/session";
import { isUuid } from "@/lib/teacher-queries";

/**
 * Who may talk to whom, and the only code in the repo that opens a thread.
 *
 * Two rules live here and nowhere else, because both of them are the kind that
 * gets quietly re-derived at a third call site and then gets it wrong once.
 *
 * ── Rule one: a conversation needs a reason to exist ─────────────────────────
 *
 * A thread may exist only when a booking already links this student and this
 * teacher, or when the student themselves sent that teacher a custom request.
 * There are no cold messages to a child, and that is not a policy this file
 * merely believes: `ensureConversation` derives the link itself, from the
 * database, using the student id off the SESSION and the teacher profile id off
 * the route. It never accepts a booking id from a form, because a form field is
 * a suggestion from a browser and this one would be a suggestion about which
 * child an adult is allowed to write to.
 *
 * The shape of the function is what enforces the direction. `ensureConversation`
 * takes the student from `input.user`, so a teacher calling it would be opening
 * a thread with themselves cast as the student, which finds no booking and no
 * request and is refused. A teacher therefore has no way to reach a student who
 * has not first booked or asked. Teachers reply in threads that already exist.
 *
 * An admin cannot open one either. `participationFor` hands an admin the role
 * `"admin"` on any conversation, which is read-only everywhere it is used.
 *
 * ── Rule two: the consent gate is `canBook`, asked positively ────────────────
 *
 * `chatConsentRefusal` is `canBook()` phrased as a refusal, with the same three
 * sentences S4 checkout and S5 lesson joining use. A suspended account, a
 * restricted one, and one whose `consentStatus` is null are all refused. The
 * null case is the one that matters: `user.status` defaults to `active` in the
 * database, so an account that reached the table without going through
 * `signupAction` reads as active with no consent row at all. Simplifying this to
 * `!isRestricted(user)` would wave exactly that account through, which is why
 * `src/lib/session.ts` asks for a yes rather than for the absence of a no.
 */

/* ────────────────────────────────────────────────────────────────────────────
   Refusals
   ──────────────────────────────────────────────────────────────────────────── */

export type ChatRefusalCode =
  | "not_signed_in"
  | "account_suspended"
  | "consent_required"
  | "no_relationship"
  | "not_a_participant"
  | "database_unavailable"
  | "bad_request";

export type ChatRefusal = {
  error: ChatRefusalCode;
  /** Reader-facing. Sentence case, no em dashes. */
  message: string;
  httpStatus: number;
};

/**
 * The three sentences, in one place, so nothing invents a fourth.
 *
 * These extend the checkout refusals in `src/lib/booking/checkout.ts` the way
 * S5's lesson page extended them: same shape, same reassurance, the verb
 * changed. They also have to match what `src/app/account/page.tsx` already
 * promises, which says in so many words that booking, messaging and lessons are
 * closed together and open together. A student reading one sentence at checkout
 * and a differently worded one here would reasonably conclude the two are
 * separate problems.
 */
export const CHAT_REFUSAL_COPY = {
  suspended:
    "This account is suspended, so messaging is closed. Please get in touch and we will look into it with you.",
  restricted:
    "A parent or guardian needs to approve your account before you can message a teacher. We have emailed them a consent link, and you can send it again from your account page.",
  unknownConsent:
    "Your consent details are not recorded, so messaging stays switched off. Please get in touch and we will sort it out with you.",
  noRelationship:
    "You can message a teacher once you have booked a lesson with them, or after you have sent them a request for a custom plan.",
} as const;

/** Reader-facing sentence for a database that is absent or unreachable. */
const DATABASE_UNAVAILABLE =
  "Messages are not available right now. Please try again in a moment.";

export function chatRefusal(
  error: ChatRefusalCode,
  message: string,
  httpStatus: number,
): ChatRefusal {
  return { error, message, httpStatus };
}

/** The one place a "we cannot reach Postgres" refusal is built. */
export function databaseRefusal(): ChatRefusal {
  return chatRefusal("database_unavailable", DATABASE_UNAVAILABLE, 503);
}

/**
 * Null when this account may chat. A refusal otherwise.
 *
 * The three states are told apart only so the reader gets the sentence that
 * fits their account; `canBook` refuses all three on its own. Exactly the
 * three-way split `startCheckout` makes, in the same order.
 */
export function chatConsentRefusal(
  user: Pick<AuthUser, "status" | "consentStatus">,
): ChatRefusal | null {
  if (isSuspended(user)) {
    return chatRefusal("account_suspended", CHAT_REFUSAL_COPY.suspended, 403);
  }
  if (isRestricted(user)) {
    return chatRefusal("consent_required", CHAT_REFUSAL_COPY.restricted, 403);
  }
  if (!canBook(user)) {
    /* Active, not restricted, and still no recorded approval. Signup cannot
       produce this, so promising a consent email is on its way would be a
       guess, and the copy does not make one. */
    return chatRefusal("consent_required", CHAT_REFUSAL_COPY.unknownConsent, 403);
  }
  return null;
}

/* ────────────────────────────────────────────────────────────────────────────
   Participation
   ──────────────────────────────────────────────────────────────────────────── */

/** How a reader is related to a conversation. Not a database value. */
export type ChatViewerRole = "student" | "teacher" | "admin";

export type ConversationParticipation = {
  conversationId: string;
  studentId: string;
  teacherProfileId: string;
  teacherUserId: string;
  /**
   * The teacher profile's application status, as it stands right now.
   *
   * Carried on the participation rather than fetched again by each caller,
   * because it is the answer to "is this adult still one of ours" and every
   * caller that awards the `teacher` role has to ask it. See
   * `teacherTakenDown` below for why.
   */
  teacherStatus: string;
  role: ChatViewerRole;
  /* Read-side: reflects what the source column can hold, including S11's
     "order" value (added inert, no writer yet - see BUILD-PLAYBOOK-V2.md
     S11 contract, Build A non-goals). Write-side types below stay
     "booking" | "custom_request" on purpose: nothing may write "order" this
     session. */
  source: "booking" | "custom_request" | "order";
  bookingId: string | null;
  customRequestId: string | null;
};

/**
 * A teacher whose profile is no longer approved, reading or writing as one.
 *
 * The only takedown this product has is moving an approved application to
 * `rejected` (`decideApplicationAction` allows it and says so). That sets
 * `teacher_profiles.status`, `is_live = false` and `user.is_teacher = false`,
 * and touches nothing else: it does not suspend the account, so `user.status`
 * stays `active` and the consent gate waves them through. Their conversations
 * with children survive the takedown, and without this line so would their
 * ability to read and write in them.
 *
 * S5's lesson page draws exactly this line for the host door
 * (`src/app/lessons/[id]/page.tsx`), and `sendOffer` draws it for plans. Chat is
 * the third door and it needs the same lock, because `/api/chat/conversations/*`
 * and every Server Action are reachable without the portal pages that redirect.
 */
export function teacherTakenDown(
  participation: Pick<ConversationParticipation, "role" | "teacherStatus">,
): boolean {
  return participation.role === "teacher" && participation.teacherStatus !== "approved";
}

/** The one sentence a taken-down teacher reads, wherever they meet the door. */
export const TEACHER_TAKEN_DOWN_MESSAGE =
  "Your teaching profile is not approved, so this conversation is closed to you. Please get in touch and we will look into it with you.";

/**
 * Who this viewer is in this conversation, or null if they are nobody in it.
 *
 * Roles are tested in order of closeness to the row, exactly as
 * `lessonForViewer` and `bookingByReference` do, so an admin who is also this
 * conversation's student reads as the student: their own thread with their own
 * composer, not a moderation view of it.
 *
 * The teacher's user id and profile status are selected alongside, because every
 * caller that wants to know "did I write this", "who is the other party" or "is
 * this teacher still approved" needs them, and a second round trip for two
 * columns on a row already being read is waste.
 */
export async function participationFor(
  conversationId: string,
  user: Pick<AuthUser, "id" | "isAdmin">,
): Promise<ConversationParticipation | null> {
  const db = getDb();
  if (!db) return null;

  /* Shape-checked before it reaches Postgres. The column is a uuid, so a
     hand-typed id raises a driver error rather than matching nothing, and an
     error page is a worse answer to a bad url than a plain 404. */
  if (!isUuid(conversationId)) return null;

  const [row] = await db
    .select({
      id: conversations.id,
      studentId: conversations.studentId,
      teacherProfileId: conversations.teacherProfileId,
      teacherUserId: teacherProfiles.userId,
      teacherStatus: teacherProfiles.status,
      source: conversations.source,
      bookingId: conversations.bookingId,
      customRequestId: conversations.customRequestId,
    })
    .from(conversations)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, conversations.teacherProfileId))
    .where(eq(conversations.id, conversationId))
    .limit(1);

  if (!row) return null;

  const role: ChatViewerRole | null =
    row.studentId === user.id
      ? "student"
      : row.teacherUserId === user.id
        ? "teacher"
        : user.isAdmin
          ? "admin"
          : null;

  if (!role) return null;

  return {
    conversationId: row.id,
    studentId: row.studentId,
    teacherProfileId: row.teacherProfileId,
    teacherUserId: row.teacherUserId,
    teacherStatus: row.teacherStatus,
    role,
    source: row.source,
    bookingId: row.bookingId,
    customRequestId: row.customRequestId,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   Opening a conversation
   ──────────────────────────────────────────────────────────────────────────── */

export type EnsureConversationInput = {
  user: Pick<AuthUser, "id" | "status" | "consentStatus">;
  teacherProfileId: string;
  source: "booking" | "custom_request";
  /** Required when source is "custom_request". Ignored otherwise. */
  customRequestId?: string | null;
  db?: DbOrTx;
};

export type EnsureConversationResult =
  | { ok: true; conversationId: string; created: boolean }
  | { ok: false; refusal: ChatRefusal };

/**
 * The student's link to this teacher, derived rather than accepted.
 *
 * A booking of any status except `cancelled` counts. A student whose lesson was
 * refunded or whose teacher moved it still has a real relationship with that
 * teacher and every reason to be able to write to them about it; only a
 * cancellation with nothing left behind it is not a reason to open a thread.
 *
 * The most recent one wins, so the thread points at the booking a student is
 * most likely to be asking about.
 */
async function newestBookingLink(
  db: DbOrTx,
  studentId: string,
  teacherProfileId: string,
): Promise<string | null> {
  const [row] = await db
    .select({ id: bookings.id })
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

  return row?.id ?? null;
}

/**
 * Opens the conversation between this student and this teacher, or returns the
 * one that already exists.
 *
 * THE ONLY CODE IN THE REPO THAT INSERTS INTO `conversations`. Every path that
 * could open a thread calls this: the "message your teacher" control on a
 * booking, and the custom-plan request form. Nothing else writes that table and
 * nothing else re-derives the rule, for the same reason `fulfilPayment` is the
 * only writer of a booking and `ensureLessonRoom` the only creator of a room.
 * A second copy of a safety rule is a second chance to get it wrong.
 *
 * Order matters, and it is: consent, then relationship, then the row.
 *
 * ── One thread per pair ──────────────────────────────────────────────────────
 *
 * Whatever brought it into being, a student and a teacher have at most one
 * conversation. A student who books, then later asks for a custom plan, should
 * not find their history split across two threads with the same person. So an
 * existing row is returned with `created: false`, and only the ids that are
 * still null are filled in: `source` is never downgraded and an id that is
 * already set is never overwritten, because the first reason a thread existed
 * stays true after a second one arrives.
 *
 * ── The race ─────────────────────────────────────────────────────────────────
 *
 * There is no unique index on (student_id, teacher_profile_id), and S6 does not
 * add one: the schema is S1's and this session was told not to redefine it. So
 * two clicks landing together would otherwise both find nothing and both insert.
 * The insert therefore runs inside a transaction that first takes a
 * transaction-scoped advisory lock keyed on the pair, the same device
 * `src/lib/lessons/attendance.ts` uses to serialise attendance writes. It is
 * released by COMMIT or ROLLBACK either way, so there is no unlock to forget,
 * and the second caller re-reads inside the lock and finds the first one's row.
 */
export async function ensureConversation(
  input: EnsureConversationInput,
): Promise<EnsureConversationResult> {
  /* 1. The consent gate. The S6 half of the locked age gate, and the same
        three sentences a 13-15 student reads at checkout and on a lesson. */
  const refusal = chatConsentRefusal(input.user);
  if (refusal) return { ok: false, refusal };

  if (!isUuid(input.teacherProfileId)) {
    return { ok: false, refusal: chatRefusal("bad_request", CHAT_REFUSAL_COPY.noRelationship, 400) };
  }

  const db = input.db ?? getDb();
  if (!db) return { ok: false, refusal: databaseRefusal() };

  /* 2. The relationship, derived here rather than named by the caller. */
  let bookingId: string | null = null;
  let customRequestId: string | null = null;

  if (input.source === "custom_request") {
    if (!input.customRequestId || !isUuid(input.customRequestId)) {
      return {
        ok: false,
        refusal: chatRefusal("no_relationship", CHAT_REFUSAL_COPY.noRelationship, 403),
      };
    }

    /* Both halves are re-checked against the session's own student id. A
       request id is a uuid somebody could have got from anywhere, and the row
       it names has to be this student's request to this teacher or it is not a
       reason for this thread to exist. */
    const [request] = await db
      .select({ id: customRequests.id })
      .from(customRequests)
      .where(
        and(
          eq(customRequests.id, input.customRequestId),
          eq(customRequests.studentId, input.user.id),
          eq(customRequests.teacherProfileId, input.teacherProfileId),
        ),
      )
      .limit(1);

    if (!request) {
      return {
        ok: false,
        refusal: chatRefusal("no_relationship", CHAT_REFUSAL_COPY.noRelationship, 403),
      };
    }
    customRequestId = request.id;
  } else {
    bookingId = await newestBookingLink(db, input.user.id, input.teacherProfileId);
    if (!bookingId) {
      return {
        ok: false,
        refusal: chatRefusal("no_relationship", CHAT_REFUSAL_COPY.noRelationship, 403),
      };
    }
  }

  /* 3. The row. `requireDb()` when the caller passed no handle, because the
        transaction below needs a client rather than either handle: a caller who
        already has a `tx` is inside somebody else's transaction and must not
        open a second one. */
  if (input.db) {
    return upsertConversation(input.db, {
      studentId: input.user.id,
      teacherProfileId: input.teacherProfileId,
      source: input.source,
      bookingId,
      customRequestId,
    });
  }

  return requireDb().transaction(async (tx) => {
    /* hashtextextended gives the bigint pg_advisory_xact_lock wants from a
       text key. The cast is explicit because a bare parameter arrives as
       `unknown` and Postgres cannot then choose between the overloads. */
    const key = `${input.user.id}:${input.teacherProfileId}`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`);

    return upsertConversation(tx, {
      studentId: input.user.id,
      teacherProfileId: input.teacherProfileId,
      source: input.source,
      bookingId,
      customRequestId,
    });
  });
}

/**
 * Reads or writes the single row for one pair.
 *
 * Split out so the locked path and the "I am already inside your transaction"
 * path share one body. It assumes the relationship has been proved and the
 * consent gate has run; it is not exported, so nothing can call it without
 * going through `ensureConversation`.
 */
async function upsertConversation(
  db: DbOrTx,
  values: {
    studentId: string;
    teacherProfileId: string;
    source: "booking" | "custom_request";
    bookingId: string | null;
    customRequestId: string | null;
  },
): Promise<EnsureConversationResult> {
  const [existing] = await db
    .select({
      id: conversations.id,
      bookingId: conversations.bookingId,
      customRequestId: conversations.customRequestId,
    })
    .from(conversations)
    .where(
      and(
        eq(conversations.studentId, values.studentId),
        eq(conversations.teacherProfileId, values.teacherProfileId),
      ),
    )
    .limit(1);

  if (existing) {
    /* Fill in only what is still missing. A thread that started as a booking
       and later carries a custom request should point at both, and the id that
       was there first is the one that stays: overwriting it would rewrite the
       reason the thread was allowed to exist in the first place. `source` is
       left alone entirely for the same reason. */
    const patch: { bookingId?: string; customRequestId?: string } = {};
    if (!existing.bookingId && values.bookingId) patch.bookingId = values.bookingId;
    if (!existing.customRequestId && values.customRequestId) {
      patch.customRequestId = values.customRequestId;
    }

    if (Object.keys(patch).length > 0) {
      await db.update(conversations).set(patch).where(eq(conversations.id, existing.id));
    }

    return { ok: true, conversationId: existing.id, created: false };
  }

  const [created] = await db
    .insert(conversations)
    .values({
      studentId: values.studentId,
      teacherProfileId: values.teacherProfileId,
      source: values.source,
      bookingId: values.bookingId,
      customRequestId: values.customRequestId,
    })
    .returning({ id: conversations.id });

  return { ok: true, conversationId: created.id, created: true };
}
