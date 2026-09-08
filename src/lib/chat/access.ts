import "server-only";

import { and, desc, eq, ne, sql } from "drizzle-orm";

import type { AuthUser } from "@/lib/auth";
import { getDb, requireDb, type DbOrTx } from "@/lib/db";
import { conversations, orders, orderSessions, teacherProfiles } from "@/lib/db/schema";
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
 * A thread may exist only when this student has an `order_sessions` row
 * assigned to this teacher. There are no cold messages to a child, and that is
 * not a policy this file merely believes: `ensureConversation` derives the link
 * itself, from the database, using the student id off the SESSION and the
 * teacher profile id off the route. It never accepts an order or session id
 * from a form, because a form field is a suggestion from a browser and this one
 * would be a suggestion about which child an adult is allowed to write to.
 *
 * **S12 note, since this rule changed here rather than in `BUILD-PLAYBOOK-V2.md`'s
 * own plan:** the pre-pivot rule ("a booking, or a custom request") is retired
 * along with `bookings`/`custom_requests` themselves, which this session drops.
 * S11 already added `conversations.orderId`/`orderSessionId`, inert and
 * explicitly flagged as a later session's job to wire up ("who initiates - see
 * BUILD-PLAYBOOK-V2.md S11 contract, Build A non-goals"). With nowhere left to
 * defer to, this session wires the read side the same way `bookings` used to:
 * an assigned, non-cancelled `order_sessions` row is now the one relationship
 * that justifies a thread, exactly as an unfulfilled booking used to be one and
 * a cancelled one was not. The harder half of that S11-flagged question - WHO
 * may call `ensureConversation` with this new source, i.e. whether a teacher or
 * an admin should also be able to open one - is left exactly as undecided as
 * S11 left it: this session only re-points the existing student-initiated path
 * (`openConversationAction`) at the new table, it does not add a second one.
 *
 * The shape of the function is what enforces the direction. `ensureConversation`
 * takes the student from `input.user`, so a teacher calling it would be opening
 * a thread with themselves cast as the student, which finds no assigned session
 * and is refused. A teacher therefore has no way to reach a student who has not
 * first been assigned a lesson with them. Teachers reply in threads that
 * already exist.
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

/**
 * Who is looking at a conversation, and who is writing in one.
 *
 * Until S13 these were `Pick<AuthUser, "id" | "isAdmin">`, because an admin was
 * a public account with a flag on it. An administrator is now a row in a
 * different table with no `AuthUser` to Pick from at all, so the shape the chat
 * code actually needs is written out here instead.
 *
 * Note what the shape says: every branch in this module and in queries.ts,
 * messages.ts and admin-queries.ts turns on the BOOLEAN, never on the id. That
 * is what lets oversight keep working with the sentinel observer in
 * admin-queries.ts, whose id deliberately matches no row anywhere. Nothing here
 * needs an admin to exist in `user`, and nothing here should be changed so that
 * it does.
 */
export type ChatViewer = Pick<AuthUser, "id"> & { isAdmin: boolean };

/** A viewer who may also post. The extra columns are the consent gate. */
export type ChatAuthor = Pick<AuthUser, "id" | "name" | "status" | "consentStatus"> & {
  isAdmin: boolean;
};

/** The public site never has an administrator, so this is every viewer there. */
export function asViewer<T extends Pick<AuthUser, "id">>(user: T): T & { isAdmin: false } {
  return { ...user, isAdmin: false };
}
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
    "You can message a teacher once an admin has assigned you a lesson with them.",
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
  /* Read-side: reflects what the source column can hold. "booking" and
     "custom_request" are historical values only, still legitimately carried
     by a thread opened before S12 - nothing writes either any more, since
     `bookings`/`custom_requests` are dropped this session. "order" is the
     one value `ensureConversation` can produce from here on. */
  source: "booking" | "custom_request" | "order";
  orderId: string | null;
  orderSessionId: string | null;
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
  user: ChatViewer,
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
      orderId: conversations.orderId,
      orderSessionId: conversations.orderSessionId,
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
    orderId: row.orderId,
    orderSessionId: row.orderSessionId,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   Opening a conversation
   ──────────────────────────────────────────────────────────────────────────── */

export type EnsureConversationInput = {
  user: Pick<AuthUser, "id" | "status" | "consentStatus">;
  teacherProfileId: string;
  source: "order";
  db?: DbOrTx;
};

export type EnsureConversationResult =
  | { ok: true; conversationId: string; created: boolean }
  | { ok: false; refusal: ChatRefusal };

/**
 * The student's link to this teacher, derived rather than accepted.
 *
 * An `order_sessions` row of any status except `cancelled` counts, joined
 * through `orders` for the student id (an `order_sessions` row carries only a
 * `teacherProfileId`, never a student one directly). A student whose lesson
 * was later cancelled by an admin still has a real relationship with that
 * teacher and every reason to be able to write to them about it; only a
 * cancellation with nothing left behind it is not a reason to open a thread -
 * the exact rule `bookings`' own status check used to apply.
 *
 * The most recent one wins, so the thread points at the session a student is
 * most likely to be asking about.
 */
async function newestOrderSessionLink(
  db: DbOrTx,
  studentId: string,
  teacherProfileId: string,
): Promise<{ orderId: string; orderSessionId: string } | null> {
  const [row] = await db
    .select({ orderId: orderSessions.orderId, orderSessionId: orderSessions.id })
    .from(orderSessions)
    .innerJoin(orders, eq(orders.id, orderSessions.orderId))
    .where(
      and(
        eq(orders.studentId, studentId),
        eq(orderSessions.teacherProfileId, teacherProfileId),
        ne(orderSessions.status, "cancelled"),
      ),
    )
    .orderBy(desc(orderSessions.startsAt))
    .limit(1);

  return row ?? null;
}

/**
 * Opens the conversation between this student and this teacher, or returns the
 * one that already exists.
 *
 * THE ONLY CODE IN THE REPO THAT INSERTS INTO `conversations`. Every path that
 * could open a thread calls this: since S12, that is only the "message your
 * teacher" control on an assigned order session (`openConversationAction`).
 * Nothing else writes that table and nothing else re-derives the rule, for the
 * same reason `fulfilPayment` used to be the only writer of a booking and
 * `ensureLessonRoom` the only creator of a room. A second copy of a safety rule
 * is a second chance to get it wrong.
 *
 * Order matters, and it is: consent, then relationship, then the row.
 *
 * ── One thread per pair ──────────────────────────────────────────────────────
 *
 * A student and a teacher have at most one conversation. So an existing row is
 * returned with `created: false`, and only the ids that are still null are
 * filled in: an id that is already set is never overwritten, because the first
 * reason a thread existed stays true after a second one arrives (a student
 * assigned a second, later session with the same teacher should not find their
 * history split across two threads with that person). A pre-S12 thread whose
 * `source` is the historical `"booking"` or `"custom_request"` is left exactly
 * as it is: `source` itself is never rewritten, on an existing row, by design.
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
  const link = await newestOrderSessionLink(db, input.user.id, input.teacherProfileId);
  if (!link) {
    return {
      ok: false,
      refusal: chatRefusal("no_relationship", CHAT_REFUSAL_COPY.noRelationship, 403),
    };
  }

  /* 3. The row. `requireDb()` when the caller passed no handle, because the
        transaction below needs a client rather than either handle: a caller who
        already has a `tx` is inside somebody else's transaction and must not
        open a second one. */
  if (input.db) {
    return upsertConversation(input.db, {
      studentId: input.user.id,
      teacherProfileId: input.teacherProfileId,
      orderId: link.orderId,
      orderSessionId: link.orderSessionId,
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
      orderId: link.orderId,
      orderSessionId: link.orderSessionId,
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
    orderId: string;
    orderSessionId: string;
  },
): Promise<EnsureConversationResult> {
  const [existing] = await db
    .select({
      id: conversations.id,
      orderId: conversations.orderId,
      orderSessionId: conversations.orderSessionId,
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
    /* Fill in only what is still missing. A pre-S12 thread whose `source` is
       the historical "booking"/"custom_request" now also gets an order/
       session link the first time this pair is assigned one, and the id that
       was there first (from an earlier assignment) is the one that stays:
       overwriting it would rewrite which session justified the thread first.
       `source` itself is never rewritten here, for the same reason. */
    const patch: { orderId?: string; orderSessionId?: string } = {};
    if (!existing.orderId) patch.orderId = values.orderId;
    if (!existing.orderSessionId) patch.orderSessionId = values.orderSessionId;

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
      source: "order",
      orderId: values.orderId,
      orderSessionId: values.orderSessionId,
    })
    .returning({ id: conversations.id });

  return { ok: true, conversationId: created.id, created: true };
}
