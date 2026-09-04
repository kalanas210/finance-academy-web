import "server-only";

import { and, asc, desc, eq, inArray, or, sql, type SQL, type SQLWrapper } from "drizzle-orm";

import type { AuthUser } from "@/lib/auth";
import { isValidTimezone } from "@/lib/booking/timezones";
import { participationFor, teacherTakenDown, type ChatViewerRole } from "@/lib/chat/access";
import { splitTotal } from "@/lib/chat/offers";
import { getDb } from "@/lib/db";
import {
  bookings,
  conversations,
  customRequests,
  gigs,
  messages,
  offers,
  reports,
  teacherProfiles,
  user as userTable,
} from "@/lib/db/schema";
import { formatMinor } from "@/lib/money";
import type { Currency } from "@/lib/regions";
import { isUuid } from "@/lib/teacher-queries";

/**
 * Every read the chat surfaces make, in one module.
 *
 * Three things are decided here rather than in the pages that render them,
 * because three different surfaces render each of them and a disagreement
 * between two of them is a support conversation.
 *
 * ── The unread rule ──────────────────────────────────────────────────────────
 *
 * A message is unread when ALL of these hold:
 *
 *   it is in this conversation
 *   AND it is not blocked            -- a held-back message never counts
 *   AND somebody else sent it        -- your own message is never unread
 *   AND it arrived after your own read marker
 *
 * That predicate is written exactly once, in `unreadCountSql` below, and the
 * conversation lists, the thread view, the nav badges and `/api/chat/unread` all
 * use that one copy. A badge saying 2 beside a thread showing 3 new messages is
 * the sort of thing a parent notices and nobody can explain.
 *
 * An admin's unread count is always zero. An admin is an observer, not a
 * participant: a moderation queue is not an inbox, and a read marker somebody
 * might later be asked about in a safeguarding review must mean "the student
 * read this", not "an adult happened to open the page".
 *
 * ── Blocked visibility ───────────────────────────────────────────────────────
 *
 * `threadForViewer` returns a blocked message only when the viewer sent it, or
 * the viewer is an admin. That filter is in the QUERY, not in the component. A
 * component that forgot would be a child reading contact details an adult sent
 * them, which is the exact failure the soft block exists to prevent, so the row
 * never reaches the render in the first place.
 *
 * ── Which clock ──────────────────────────────────────────────────────────────
 *
 * `ThreadView.timezone` is the zone every time in the thread renders in: the
 * newest booking's stored zone if there is one, else the teacher's. Never the
 * browser's and never the server's, matching `lessonForViewer`. Every Date is
 * turned into an ISO string here, because these objects cross into client
 * components and a Date does not survive that boundary usefully.
 */

/* ────────────────────────────────────────────────────────────────────────────
   The shapes the surfaces render
   ──────────────────────────────────────────────────────────────────────────── */

export type ConversationListItem = {
  id: string;
  /** The other party, as this viewer sees them. */
  otherName: string;
  /** The teacher's public slug. Present on both lists; the student list links it. */
  teacherSlug: string;
  /* Read-side: includes S11's inert "order" value - see
     BUILD-PLAYBOOK-V2.md S11 contract, Build A non-goals. */
  source: "booking" | "custom_request" | "order";
  /** ISO UTC, or null when nothing has been delivered yet. */
  lastMessageAt: string | null;
  /** First 90 characters of the newest DELIVERED message. "" when there is none. */
  lastMessagePreview: string;
  unread: number;
  hasOpenOffer: boolean;
  /** ISO UTC of the newest live offer's expiry, or null. */
  openOfferExpiresAt: string | null;
};

export type ThreadMessage = {
  id: string;
  senderRole: "student" | "teacher" | "system";
  senderName: string;
  /** False for every message when the viewer is an admin. */
  mine: boolean;
  body: string;
  blocked: boolean;
  filterMatches: string[];
  createdAt: string;
};

export type ThreadOffer = {
  id: string;
  status: "sent" | "accepted" | "declined" | "expired" | "withdrawn";
  sessionsCount: number;
  durationMinutes: number;
  /** ISO UTC, chronological. */
  proposedTimes: string[];
  totalMinor: number;
  currency: Currency;
  /** formatMinor(totalMinor, currency). */
  totalLabel: string;
  /** formatMinor(perSession, currency), from splitTotal()[0]. */
  perSessionLabel: string;
  expiresAt: string | null;
  respondedAt: string | null;
  createdAt: string;
  gigId: string | null;
  gigTitle: string | null;
};

export type CustomRequestView = {
  id: string;
  subject: string;
  goals: string | null;
  preferredSchedule: string | null;
  sessionsPerWeek: number | null;
  budgetMinor: number | null;
  budgetCurrency: Currency | null;
  budgetLabel: string | null;
  status: "open" | "offered" | "accepted" | "declined" | "expired" | "withdrawn";
  createdAt: string;
};

export type ThreadView = {
  conversationId: string;
  role: ChatViewerRole;
  otherName: string;
  studentName: string;
  teacherName: string;
  teacherSlug: string;
  teacherProfileId: string;
  source: "booking" | "custom_request" | "order";
  /** The zone every time in this thread is rendered in. */
  timezone: string;
  messages: ThreadMessage[];
  offers: ThreadOffer[];
  customRequest: CustomRequestView | null;
  unread: number;
  /** ISO UTC, read once at the top of the render. */
  serverNow: string;
};

/** What the SSE route filters on. Admins get `{ admin: true }`. */
export type ChatScope = { admin: true } | { admin: false; conversationIds: string[] };

/* ────────────────────────────────────────────────────────────────────────────
   The unread predicate, written once
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * The floor for "since I last read".
 *
 * A null marker means the viewer has never opened the thread, so every
 * delivered message in it is unread. Comparing against the epoch rather than
 * writing `(marker is null or created_at > marker)` keeps the predicate one
 * expression, which is the whole point of having exactly one copy of it.
 */
const EPOCH = sql`timestamp with time zone 'epoch'`;

/**
 * The correlated count of unread messages for one conversation row.
 *
 * `viewerId` is whatever identifies the reader in the surrounding query: a bound
 * student id, or the `teacher_profiles.user_id` column when the query has joined
 * it. `readMarker` is that side's own column on `conversations`.
 *
 * `is distinct from` rather than `<>` because `messages.sender_id` is nullable:
 * the reference is `on delete set null`, so a message whose author's account has
 * gone reads as sender null. `null <> 'abc'` is null, which a WHERE clause drops,
 * and the message would silently stop counting. It was not written by this
 * viewer, so it counts.
 *
 * Only usable in a query whose FROM includes `conversations`, and, when
 * `viewerId` is a column, `teacher_profiles`.
 */
function unreadCountSql(viewerId: SQLWrapper | string, readMarker: SQLWrapper): SQL<number> {
  return sql<number>`(
    select count(*)::int
      from ${messages}
     where ${messages.conversationId} = ${conversations.id}
       and ${messages.blocked} = false
       and ${messages.senderId} is distinct from ${viewerId}
       and ${messages.createdAt} > coalesce(${readMarker}, ${EPOCH})
  )`;
}

/**
 * The newest DELIVERED body, trimmed to a list row. Blocked rows are invisible.
 *
 * `id` is the tiebreak, and it is not decoration. `messages.created_at` defaults
 * to `now()`, which in Postgres is the TRANSACTION's start time rather than the
 * statement's, so two rows written inside one transaction carry the identical
 * timestamp. Ordering on the timestamp alone then leaves Postgres free to return
 * them in either order, and a list row that shows a different preview on each
 * refresh is a bug nobody can reproduce. A random uuid is not chronological, but
 * it is stable, and stability is the property this needs.
 */
const PREVIEW_SQL = sql<string | null>`(
  select left(${messages.body}, 90)
    from ${messages}
   where ${messages.conversationId} = ${conversations.id}
     and ${messages.blocked} = false
   order by ${messages.createdAt} desc, ${messages.id} desc
   limit 1
)`;

/**
 * Whether a live offer is waiting, and when it lapses.
 *
 * "Live" is `sent` and not past its expiry. An offer whose `expires_at` has
 * passed but which the ten-minute sweep has not yet marked `expired` must not
 * light up a list row promising something a student can no longer accept.
 */
const OPEN_OFFER_EXPIRES_SQL = sql<Date | null>`(
  select max(${offers.expiresAt})
    from ${offers}
   where ${offers.conversationId} = ${conversations.id}
     and ${offers.status} = 'sent'
     and (${offers.expiresAt} is null or ${offers.expiresAt} > now())
)`;

const HAS_OPEN_OFFER_SQL = sql<boolean>`exists (
  select 1
    from ${offers}
   where ${offers.conversationId} = ${conversations.id}
     and ${offers.status} = 'sent'
     and (${offers.expiresAt} is null or ${offers.expiresAt} > now())
)`;

/** A Date column that may be null, as an ISO string a client component can hold. */
function iso(value: Date | null | undefined): string | null {
  return value ? new Date(value).toISOString() : null;
}

/* ────────────────────────────────────────────────────────────────────────────
   The two conversation lists
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Every conversation this student is in, newest activity first.
 *
 * A thread with no messages yet still appears: a custom request opens a thread
 * before the teacher has answered, and a student who cannot see it would think
 * their request went nowhere. `coalesce(last_message_at, created_at)` is what
 * keeps those at the top where they belong rather than at the bottom under
 * every old conversation.
 */
export async function conversationsForStudent(studentId: string): Promise<ConversationListItem[]> {
  const db = getDb();
  if (!db) return [];

  const rows = await db
    .select({
      id: conversations.id,
      source: conversations.source,
      lastMessageAt: conversations.lastMessageAt,
      otherName: teacherProfiles.displayName,
      teacherSlug: teacherProfiles.slug,
      unread: unreadCountSql(studentId, conversations.studentLastReadAt),
      preview: PREVIEW_SQL,
      hasOpenOffer: HAS_OPEN_OFFER_SQL,
      openOfferExpiresAt: OPEN_OFFER_EXPIRES_SQL,
    })
    .from(conversations)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, conversations.teacherProfileId))
    .where(eq(conversations.studentId, studentId))
    .orderBy(desc(sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`));

  return rows.map((row) => ({
    id: row.id,
    otherName: row.otherName,
    teacherSlug: row.teacherSlug,
    source: row.source,
    lastMessageAt: iso(row.lastMessageAt),
    lastMessagePreview: row.preview ?? "",
    unread: row.unread ?? 0,
    hasOpenOffer: Boolean(row.hasOpenOffer),
    openOfferExpiresAt: iso(row.openOfferExpiresAt),
  }));
}

/** The same list from the teacher's side. The other party is the student. */
export async function conversationsForTeacher(
  teacherProfileId: string,
): Promise<ConversationListItem[]> {
  const db = getDb();
  if (!db) return [];
  if (!isUuid(teacherProfileId)) return [];

  const rows = await db
    .select({
      id: conversations.id,
      source: conversations.source,
      lastMessageAt: conversations.lastMessageAt,
      otherName: userTable.name,
      teacherSlug: teacherProfiles.slug,
      /* The teacher's own user id comes from the joined profile row rather than
         from an argument, so a caller cannot pass the wrong one and quietly turn
         a teacher's own messages into unread ones. */
      unread: unreadCountSql(teacherProfiles.userId, conversations.teacherLastReadAt),
      preview: PREVIEW_SQL,
      hasOpenOffer: HAS_OPEN_OFFER_SQL,
      openOfferExpiresAt: OPEN_OFFER_EXPIRES_SQL,
    })
    .from(conversations)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, conversations.teacherProfileId))
    .innerJoin(userTable, eq(userTable.id, conversations.studentId))
    .where(eq(conversations.teacherProfileId, teacherProfileId))
    .orderBy(desc(sql`coalesce(${conversations.lastMessageAt}, ${conversations.createdAt})`));

  return rows.map((row) => ({
    id: row.id,
    otherName: row.otherName,
    teacherSlug: row.teacherSlug,
    source: row.source,
    lastMessageAt: iso(row.lastMessageAt),
    lastMessagePreview: row.preview ?? "",
    unread: row.unread ?? 0,
    hasOpenOffer: Boolean(row.hasOpenOffer),
    openOfferExpiresAt: iso(row.openOfferExpiresAt),
  }));
}

/* ────────────────────────────────────────────────────────────────────────────
   One thread
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * One conversation, for one reader, or null.
 *
 * Null covers both "there is no such conversation" and "you are nobody in it",
 * deliberately, so the pages that call it can answer 404 to each. A 403 on a
 * real id and a 404 on an invented one would confirm which conversations exist,
 * matching how `lessonForViewer` and `bookingByReference` already refuse.
 */
export async function threadForViewer(
  conversationId: string,
  user: Pick<AuthUser, "id" | "isAdmin">,
): Promise<ThreadView | null> {
  const db = getDb();
  if (!db) return null;

  const participation = await participationFor(conversationId, user);
  if (!participation) return null;

  /* A teacher whose profile has been taken down reads as nobody here, exactly
     as they read as nobody at the lesson room door. The thread is a child's
     messages and the only takedown this product has does not suspend the
     account, so without this an adult we have removed keeps a live read of every
     conversation they were ever in through `/api/chat/conversations/<id>`. Null
     rather than a refusal, so the route answers 404 like every other "you are
     nobody in this" and confirms nothing. */
  if (teacherTakenDown(participation)) return null;

  const isAdmin = participation.role === "admin";

  const [head] = await db
    .select({
      id: conversations.id,
      source: conversations.source,
      customRequestId: conversations.customRequestId,
      studentId: conversations.studentId,
      studentName: userTable.name,
      teacherProfileId: teacherProfiles.id,
      teacherUserId: teacherProfiles.userId,
      teacherName: teacherProfiles.displayName,
      teacherSlug: teacherProfiles.slug,
      teacherTimezone: teacherProfiles.timezone,
      unread: isAdmin
        ? sql<number>`0`
        : participation.role === "student"
          ? unreadCountSql(user.id, conversations.studentLastReadAt)
          : unreadCountSql(user.id, conversations.teacherLastReadAt),
    })
    .from(conversations)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, conversations.teacherProfileId))
    .innerJoin(userTable, eq(userTable.id, conversations.studentId))
    .where(eq(conversations.id, conversationId))
    .limit(1);

  if (!head) return null;

  /* The blocked filter, in the query. An admin sees everything; everyone else
     sees delivered messages plus their own held-back ones, because the sender
     has already been told theirs was held and hiding it afterwards would read
     as the message having vanished. */
  const visibility = isAdmin
    ? undefined
    : or(eq(messages.blocked, false), eq(messages.senderId, user.id));

  const [messageRows, offerRows, requestRows, bookingRows] = await Promise.all([
    db
      .select({
        id: messages.id,
        senderId: messages.senderId,
        body: messages.body,
        blocked: messages.blocked,
        filterMatches: messages.filterMatches,
        createdAt: messages.createdAt,
      })
      .from(messages)
      .where(
        visibility
          ? and(eq(messages.conversationId, conversationId), visibility)
          : eq(messages.conversationId, conversationId),
      )
      /* Same tiebreak as the preview, and for the same reason: messages written
         in one transaction share a `created_at`, and a thread whose two oldest
         bubbles swap places between renders is worse than a slightly arbitrary
         but fixed order. */
      .orderBy(asc(messages.createdAt), asc(messages.id)),

    db
      .select({
        id: offers.id,
        status: offers.status,
        sessionsCount: offers.sessionsCount,
        durationMinutes: offers.durationMinutes,
        proposedTimes: offers.proposedTimes,
        totalMinor: offers.totalMinor,
        currency: offers.currency,
        expiresAt: offers.expiresAt,
        respondedAt: offers.respondedAt,
        createdAt: offers.createdAt,
        gigId: offers.gigId,
        gigTitle: gigs.title,
      })
      .from(offers)
      .leftJoin(gigs, eq(gigs.id, offers.gigId))
      .where(eq(offers.conversationId, conversationId))
      .orderBy(asc(offers.createdAt), asc(offers.id)),

    head.customRequestId
      ? db
          .select()
          .from(customRequests)
          .where(eq(customRequests.id, head.customRequestId))
          .limit(1)
      : Promise.resolve([]),

    /* The newest booking between this pair, for its stored zone alone. A
       student's zone at the time they booked is the clock every other surface
       already shows them, so the thread has to agree with the receipt and the
       calendar invitation they are holding. */
    db
      .select({ timezone: bookings.timezone })
      .from(bookings)
      .where(
        and(
          eq(bookings.studentId, head.studentId),
          eq(bookings.teacherProfileId, head.teacherProfileId),
        ),
      )
      .orderBy(desc(bookings.startsAt))
      .limit(1),
  ]);

  /* A stored zone is trusted only while it is still a zone this runtime knows.
     The IANA database renames and retires entries, and an unknown identifier
     makes every Intl call on the page throw rather than render a time. */
  const candidate = bookingRows[0]?.timezone ?? head.teacherTimezone ?? "UTC";
  const timezone = isValidTimezone(candidate) ? candidate : "UTC";

  const request = requestRows[0] ?? null;

  return {
    conversationId: head.id,
    role: participation.role,
    otherName:
      participation.role === "student"
        ? head.teacherName
        : participation.role === "teacher"
          ? head.studentName
          : `${head.studentName} and ${head.teacherName}`,
    studentName: head.studentName,
    teacherName: head.teacherName,
    teacherSlug: head.teacherSlug,
    teacherProfileId: head.teacherProfileId,
    source: head.source,
    timezone,

    messages: messageRows.map((row) => {
      const senderRole: ThreadMessage["senderRole"] =
        row.senderId === head.studentId
          ? "student"
          : row.senderId === head.teacherUserId
            ? "teacher"
            : "system";

      return {
        id: row.id,
        senderRole,
        senderName:
          senderRole === "student"
            ? head.studentName
            : senderRole === "teacher"
              ? head.teacherName
              : "Lemon Learning",
        /* Never true for an admin. An admin is reading somebody else's
           conversation; nothing in it is theirs, and a bubble aligned as "mine"
           would invite a reply this codebase does not offer them. */
        mine: !isAdmin && row.senderId === user.id,
        body: row.body,
        blocked: row.blocked,
        filterMatches: row.filterMatches ?? [],
        createdAt: new Date(row.createdAt).toISOString(),
      };
    }),

    offers: offerRows.map((row) => {
      /* The per-session figure comes from the same split the accept path uses
         to freeze one amount per hold, not from a fresh division. Dividing
         again here would round differently on a total that does not divide
         evenly, and a student would read one number in the thread and pay a
         cent more or less at checkout. */
      const perSession = splitTotal(row.totalMinor, Math.max(1, row.sessionsCount))[0] ?? 0;
      const currency = row.currency as Currency;

      return {
        id: row.id,
        status: row.status,
        sessionsCount: row.sessionsCount,
        durationMinutes: row.durationMinutes,
        proposedTimes: [...(row.proposedTimes ?? [])].sort(),
        totalMinor: row.totalMinor,
        currency,
        totalLabel: formatMinor(row.totalMinor, currency),
        perSessionLabel: formatMinor(perSession, currency),
        expiresAt: iso(row.expiresAt),
        respondedAt: iso(row.respondedAt),
        createdAt: new Date(row.createdAt).toISOString(),
        gigId: row.gigId,
        gigTitle: row.gigTitle,
      };
    }),

    customRequest: request
      ? {
          id: request.id,
          subject: request.subject,
          goals: request.goals,
          preferredSchedule: request.preferredSchedule,
          sessionsPerWeek: request.sessionsPerWeek,
          budgetMinor: request.budgetMinor,
          budgetCurrency: (request.budgetCurrency as Currency | null) ?? null,
          /* A currency with no amount is legal and means "this student is
             shopping in NZD", so the label exists only when both are there. */
          budgetLabel:
            request.budgetMinor !== null && request.budgetCurrency
              ? formatMinor(request.budgetMinor, request.budgetCurrency as Currency)
              : null,
          status: request.status,
          createdAt: new Date(request.createdAt).toISOString(),
        }
      : null,

    unread: isAdmin ? 0 : (head.unread ?? 0),

    /* Read once, here, and handed down. Every relative label in the thread is
       computed against this rather than against the device clock, so a laptop
       whose time is wrong cannot decide what counts as new. */
    serverNow: new Date().toISOString(),
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   Unread totals
   ──────────────────────────────────────────────────────────────────────────── */

export async function unreadTotalForStudent(studentId: string): Promise<number> {
  const db = getDb();
  if (!db) return 0;

  const [row] = await db
    .select({
      n: sql<number>`coalesce(sum(${unreadCountSql(studentId, conversations.studentLastReadAt)}), 0)::int`,
    })
    .from(conversations)
    .where(eq(conversations.studentId, studentId));

  return row?.n ?? 0;
}

export async function unreadTotalForTeacher(teacherProfileId: string): Promise<number> {
  const db = getDb();
  if (!db) return 0;
  if (!isUuid(teacherProfileId)) return 0;

  const [row] = await db
    .select({
      n: sql<number>`coalesce(sum(${unreadCountSql(teacherProfiles.userId, conversations.teacherLastReadAt)}), 0)::int`,
    })
    .from(conversations)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, conversations.teacherProfileId))
    .where(eq(conversations.teacherProfileId, teacherProfileId));

  return row?.n ?? 0;
}

/**
 * Both totals for one account, for the nav badges and `/api/chat/unread`.
 *
 * They are separate numbers rather than one sum because they belong to two
 * different places on screen: the account card and the teacher portal's nav.
 * One account can hold both roles, and a teacher with a student badge of 3 and a
 * teaching badge of 1 is being told two true things, not one confusing one.
 */
export async function unreadTotalsForUser(
  user: Pick<AuthUser, "id">,
): Promise<{ student: number; teacher: number; total: number }> {
  const db = getDb();
  if (!db) return { student: 0, teacher: 0, total: 0 };

  /* `status = 'approved'` for the same reason `conversationIdsForViewer` asks
     it: a teacher who has been taken down can no longer read those threads, so
     a badge counting messages in them would be a number they cannot act on. */
  const [profile] = await db
    .select({ id: teacherProfiles.id })
    .from(teacherProfiles)
    .where(and(eq(teacherProfiles.userId, user.id), eq(teacherProfiles.status, "approved")))
    .limit(1);

  const [student, teacher] = await Promise.all([
    unreadTotalForStudent(user.id),
    profile ? unreadTotalForTeacher(profile.id) : Promise.resolve(0),
  ]);

  return { student, teacher, total: student + teacher };
}

/* ────────────────────────────────────────────────────────────────────────────
   The stream's scope
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Which conversations this viewer may hear live events about.
 *
 * This is the whole authorisation story for the SSE stream. `subscribeChat`
 * hands every subscriber every event in the process, on purpose, so this set is
 * the only thing standing between a viewer and somebody else's conversation ids.
 * The route re-runs it every thirty seconds, because a conversation created
 * after the stream opened is not in the set that was resolved at open time and a
 * student receiving their very first message would otherwise see nothing until
 * they reloaded.
 *
 * An admin gets `{ admin: true }` rather than a list of every id in the
 * database: chat oversight is legitimate, and the alternative is a query that
 * grows with the table and is re-run twice a minute per open admin tab.
 */
export async function conversationIdsForViewer(
  user: Pick<AuthUser, "id" | "isAdmin">,
): Promise<ChatScope> {
  if (user.isAdmin) return { admin: true };

  const db = getDb();
  if (!db) return { admin: false, conversationIds: [] };

  const rows = await db
    .select({ id: conversations.id })
    .from(conversations)
    .leftJoin(teacherProfiles, eq(teacherProfiles.id, conversations.teacherProfileId))
    .where(
      or(
        eq(conversations.studentId, user.id),
        /* The teacher branch additionally asks that the profile is still
           approved, matching `threadForViewer`. A taken-down teacher must not
           keep hearing live events about a child's thread, and the two answers
           have to agree: a stream that woke a page the read then refuses would
           be a poll loop the viewer can see. */
        and(eq(teacherProfiles.userId, user.id), eq(teacherProfiles.status, "approved")),
      ),
    );

  return { admin: false, conversationIds: rows.map((row) => row.id) };
}

/* ────────────────────────────────────────────────────────────────────────────
   Reports against this person
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Open reports whose author is this person, for the in-app notice.
 *
 * Only the two states in which the author has actually been told. A `received`
 * report has been filed and nobody has been notified yet, and surfacing it would
 * hand somebody a report about them before an admin had read it, along with a
 * fairly good guess at who filed it. The three terminal states are finished, and
 * the outcome reaches the author through the notice the transition sends rather
 * than through a standing banner.
 *
 * `responseDueAt` is what makes it actionable: the 48 hour window is the thing
 * the person is being asked to act inside.
 */
export async function openReportsAgainst(userId: string): Promise<
  {
    id: string;
    targetType: string;
    responseDueAt: string | null;
    reason: string;
  }[]
> {
  const db = getDb();
  if (!db) return [];

  const rows = await db
    .select({
      id: reports.id,
      targetType: reports.targetType,
      responseDueAt: reports.responseDueAt,
      reason: reports.reason,
    })
    .from(reports)
    .where(
      and(
        eq(reports.targetUserId, userId),
        inArray(reports.state, ["author_notified", "awaiting_response"]),
      ),
    )
    .orderBy(asc(reports.responseDueAt));

  return rows.map((row) => ({
    id: row.id,
    targetType: row.targetType,
    responseDueAt: iso(row.responseDueAt),
    reason: row.reason,
  }));
}
