import "server-only";

import { and, desc, eq, ilike, inArray, or, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { audit } from "@/lib/audit";
import { threadForViewer } from "@/lib/chat/queries";
import type { ThreadView } from "@/lib/chat/queries";
import { getDb } from "@/lib/db";
import {
  adminUsers,
  auditLog,
  conversations,
  messages,
  reports,
  teacherProfiles,
  user as userTable,
} from "@/lib/db/schema";
import {
  isNotifyOverdue,
  isReportOverdue,
  liveReportStates,
  type ReportState,
  type ReportTarget,
} from "@/lib/reports";
import { isUuid } from "@/lib/teacher-queries";
import type { ChatViewer } from "@/lib/chat/access";

/**
 * Every read the admin oversight screens do.
 *
 * Kept apart from `src/lib/chat/queries.ts` for the same reason
 * `src/lib/lessons/admin-queries.ts` is kept apart from its own participant
 * module: that one answers "may this person see this thread, and what do they
 * see in it", which is a question about a participant. This one answers "what
 * has been said across the platform, and what has been complained about", which
 * is a different question for a different reader.
 *
 * The one thing this module does NOT re-implement is the thread itself.
 * `adminConversation` delegates to `threadForViewer` with an admin viewer,
 * because the rule about which messages an admin may see (all of them,
 * including the blocked ones) lives beside the rule about which ones a student
 * may see (not the blocked ones), and two copies of that pair is one copy too
 * many.
 *
 * Every function opens with the `getDb()` guard and returns a benign default,
 * so /admin still renders with DATABASE_URL unset.
 */

/* ────────────────────────────────────────────────────────────────────────────
   The report queue
   ──────────────────────────────────────────────────────────────────────────── */

export type ReportRow = {
  id: string;
  state: ReportState;
  targetType: ReportTarget;
  reason: string;
  reporterName: string;
  targetName: string;
  /** ISO UTC. Every timestamp on these screens is rendered in UTC and says so. */
  receivedAt: string;
  responseDueAt: string | null;
  /** Either deadline has run out: the 48 hours to tell them, or their 48 to reply. */
  overdue: boolean;
};

/* Two aliases, because a report joins `user` twice for two different people and
   Postgres will not let one table appear twice under one name. */
const reporter = alias(userTable, "reporter_user");
const target = alias(userTable, "target_user");

/** Nothing on these screens has any business reading ten thousand rows. */
const MAX_ROWS = 200;

const NOBODY = "Account no longer on file";

/**
 * The overdue predicate, in SQL, matching `reportCounts` exactly.
 *
 * It has to be the same rule in both places or the "Past a deadline" tile counts
 * rows the filter behind it cannot show. Two clocks are covered: a report still
 * unacknowledged past its notify deadline, and one whose reply window has
 * lapsed. `isReportOverdue` and `isNotifyOverdue` in `src/lib/reports.ts` are the
 * per-row versions of the same pair.
 */
const OVERDUE_SQL = sql`(
  (${reports.responseDueAt} is not null and ${reports.responseDueAt} <= now())
  or (${reports.state} = 'received' and ${reports.receivedAt} + interval '48 hours' <= now())
)`;

export async function reportQueue(
  state?: ReportState | null,
  /**
   * Only rows past one of the two deadlines, whatever state they are in.
   *
   * Deliberately independent of `state`: an overdue report can be `received`
   * (nobody told the author) or `author_notified` (their reply window lapsed),
   * and the tile that counts them counts both. Filtering by a single state
   * instead was how the count and its destination came to disagree.
   */
  overdueOnly = false,
): Promise<ReportRow[]> {
  const db = getDb();
  if (!db) return [];

  /* One reading of "now" for the whole query, so two rows in the same list
     cannot disagree about whether a deadline has passed. */
  const now = new Date();

  const filters: SQL[] = [];
  if (state) filters.push(eq(reports.state, state));
  if (overdueOnly) {
    filters.push(inArray(reports.state, liveReportStates()));
    filters.push(OVERDUE_SQL);
  }

  const rows = await db
    .select({
      id: reports.id,
      state: reports.state,
      targetType: reports.targetType,
      reason: reports.reason,
      reporterName: reporter.name,
      targetName: target.name,
      teacherName: teacherProfiles.displayName,
      receivedAt: reports.receivedAt,
      responseDueAt: reports.responseDueAt,
    })
    .from(reports)
    .leftJoin(reporter, eq(reporter.id, reports.reporterId))
    .leftJoin(target, eq(target.id, reports.targetUserId))
    .leftJoin(teacherProfiles, eq(teacherProfiles.id, reports.teacherProfileId))
    .where(filters.length > 0 ? and(...filters) : undefined)
    /* Oldest first, deliberately, and the opposite of every other list in the
       admin panel. A report queue is a promise with a clock on it, so the thing
       that has been waiting longest is the thing to open next. */
    .orderBy(reports.receivedAt)
    .limit(MAX_ROWS);

  return rows.map((row) => {
    const rowState = row.state as ReportState;
    return {
      id: row.id,
      state: rowState,
      targetType: row.targetType as ReportTarget,
      reason: row.reason,
      reporterName: row.reporterName ?? NOBODY,
      /* The person, then the profile, then nobody. A report about a listing
         still names the teacher it belongs to even when the account behind it
         has gone. */
      targetName: row.targetName ?? row.teacherName ?? NOBODY,
      receivedAt: row.receivedAt.toISOString(),
      responseDueAt: row.responseDueAt?.toISOString() ?? null,
      overdue:
        isReportOverdue({ state: rowState, responseDueAt: row.responseDueAt }, now) ||
        isNotifyOverdue({ state: rowState, receivedAt: row.receivedAt }, now),
    };
  });
}

export async function reportCounts(): Promise<{ open: number; overdue: number; total: number }> {
  const db = getDb();
  if (!db) return { open: 0, overdue: 0, total: 0 };

  const live = liveReportStates();

  /* Three counts in one round trip. The overdue predicate is spelled in SQL
     rather than counted in JS because the queue can hold more rows than
     MAX_ROWS, and a dashboard number that quietly stops at two hundred is a
     dashboard number nobody can trust. It is the same rule as `isReportOverdue`
     and `isNotifyOverdue` in `src/lib/reports.ts`: the response window has
     lapsed, or the report is still unacknowledged past its notify deadline. The
     48 hours is written twice, here and there, which is one more than ideal;
     the constants live in the module that owns the rule and this is an
     aggregate that has to run inside Postgres to be trustworthy.
     `now()` rather than a bound instant, because the row this counts and the
     clock it is counted against then come from the same machine.
     `OVERDUE_SQL` is shared with `reportQueue`, so the number on the tile and
     the rows behind the link it points at can never be counting different
     things. */
  const [row] = await db
    .select({
      total: sql<number>`count(*)::int`,
      open: sql<number>`count(*) filter (where ${inArray(reports.state, live)})::int`,
      overdue: sql<number>`count(*) filter (
        where ${inArray(reports.state, live)} and ${OVERDUE_SQL}
      )::int`,
    })
    .from(reports);

  return { open: row?.open ?? 0, overdue: row?.overdue ?? 0, total: row?.total ?? 0 };
}

/* ────────────────────────────────────────────────────────────────────────────
   One report
   ──────────────────────────────────────────────────────────────────────────── */

export type ReportPerson = { id: string; name: string; email: string } | null;

export type ReportedMessage = {
  id: string;
  conversationId: string;
  body: string;
  blocked: boolean;
  filterMatches: string[];
  senderName: string | null;
  createdAt: Date;
};

export type ReportTimelineEntry = {
  action: string;
  at: Date;
  actorName: string | null;
  detail: Record<string, unknown> | null;
};

export type ReportDetail = {
  id: string;
  state: ReportState;
  targetType: ReportTarget;
  reason: string;
  detail: string | null;
  receivedAt: Date;
  authorNotifiedAt: Date | null;
  responseDueAt: Date | null;
  respondedAt: Date | null;
  resolvedAt: Date | null;
  outcome: string | null;
  reporter: ReportPerson;
  /** The author of the reported thing. Null once their account has gone. */
  author: ReportPerson;
  handledBy: string | null;
  /** The reported message, body included. Only ever rendered to an admin. */
  message: ReportedMessage | null;
  /** S12: always null. `lesson_sessions`/`gigs` are dropped along with the
      old gig/booking flow, so a legacy `targetType: "lesson"` report has
      nothing left to look up; the detail page's existing `Empty(...)`
      fallback renders unconditionally for one. */
  lesson: null;
  teacher: { profileId: string; slug: string; displayName: string } | null;
  /** Every audit row filed against this report, oldest first. */
  timeline: ReportTimelineEntry[];
};

export async function reportDetail(id: string): Promise<ReportDetail | null> {
  const db = getDb();
  /* Shape-checked before it reaches Postgres. A uuid column raises a driver
     error on a hand-typed id, and an error page is a worse answer to a bad url
     than an honest 404. */
  if (!db || !isUuid(id)) return null;

  const [row] = await db
    .select({
      report: reports,
      reporterId: reporter.id,
      reporterName: reporter.name,
      reporterEmail: reporter.email,
      authorId: target.id,
      authorName: target.name,
      authorEmail: target.email,
      teacherProfileId: teacherProfiles.id,
      teacherSlug: teacherProfiles.slug,
      teacherDisplayName: teacherProfiles.displayName,
    })
    .from(reports)
    .leftJoin(reporter, eq(reporter.id, reports.reporterId))
    .leftJoin(target, eq(target.id, reports.targetUserId))
    .leftJoin(teacherProfiles, eq(teacherProfiles.id, reports.teacherProfileId))
    .where(eq(reports.id, id))
    .limit(1);

  if (!row) return null;

  const sender = alias(userTable, "message_sender");

  /* Two independent lookups, so they cost one round trip rather than two. A
     third, for `lesson_sessions`/`gigs`, used to run here for a "lesson"
     report; both tables are dropped in S12, so `lesson` is now always null
     (see `ReportDetail`'s own field comment) and no query is left to run. */
  const [messageRows, timelineRows] = await Promise.all([
    row.report.messageId
      ? db
          .select({
            id: messages.id,
            conversationId: messages.conversationId,
            body: messages.body,
            blocked: messages.blocked,
            filterMatches: messages.filterMatches,
            createdAt: messages.createdAt,
            senderName: sender.name,
          })
          .from(messages)
          .leftJoin(sender, eq(sender.id, messages.senderId))
          .where(eq(messages.id, row.report.messageId))
          .limit(1)
      : Promise.resolve([]),

    /* The audit rows are the transition history. There is no separate events
       table for reports, on purpose: `audit_log` already records who did what
       and when, and a second table holding a second copy of the same six
       transitions would be two answers to one question. */
    db
      .select({
        action: auditLog.action,
        at: auditLog.createdAt,
        detail: auditLog.detail,
        /* Two joins and a coalesce, because `audit_log.actor_id` is polymorphic
           since S13: an id in `admin_users` or an id in `user`, told apart by
           `actor_kind`, with no foreign key to either. Every transition on this
           timeline is an admin decision, so the single join to `user` this used
           to be would now name nobody at all on the one screen whose whole
           subject is who decided what about a child's report. Each join is
           narrowed by `actor_kind` as well as by the id: without that, a
           student and an admin who happened to share an id string would both
           match and the coalesce would pick whichever it found first. */
        actorName: sql<string | null>`coalesce(${adminUsers.name}, ${userTable.name})`,
      })
      .from(auditLog)
      .leftJoin(
        adminUsers,
        and(eq(adminUsers.id, auditLog.actorId), eq(auditLog.actorKind, "admin")),
      )
      .leftJoin(userTable, and(eq(userTable.id, auditLog.actorId), eq(auditLog.actorKind, "user")))
      .where(and(eq(auditLog.entityType, "report"), eq(auditLog.entityId, id)))
      .orderBy(auditLog.createdAt)
      .limit(50),
  ]);

  const message = messageRows[0];

  return {
    id: row.report.id,
    state: row.report.state as ReportState,
    targetType: row.report.targetType as ReportTarget,
    reason: row.report.reason,
    detail: row.report.detail,
    receivedAt: row.report.receivedAt,
    authorNotifiedAt: row.report.authorNotifiedAt,
    responseDueAt: row.report.responseDueAt,
    respondedAt: row.report.respondedAt,
    resolvedAt: row.report.resolvedAt,
    outcome: row.report.outcome,
    handledBy: row.report.handledBy,
    reporter:
      row.reporterId && row.reporterName
        ? { id: row.reporterId, name: row.reporterName, email: row.reporterEmail ?? "" }
        : null,
    author:
      row.authorId && row.authorName
        ? { id: row.authorId, name: row.authorName, email: row.authorEmail ?? "" }
        : null,
    message: message
      ? {
          id: message.id,
          conversationId: message.conversationId,
          body: message.body,
          blocked: message.blocked,
          filterMatches: message.filterMatches ?? [],
          senderName: message.senderName,
          createdAt: message.createdAt,
        }
      : null,
    lesson: null,
    teacher:
      row.teacherProfileId && row.teacherSlug && row.teacherDisplayName
        ? {
            profileId: row.teacherProfileId,
            slug: row.teacherSlug,
            displayName: row.teacherDisplayName,
          }
        : null,
    timeline: timelineRows.map((entry) => ({
      action: entry.action,
      at: entry.at,
      actorName: entry.actorName,
      detail: (entry.detail as Record<string, unknown> | null) ?? null,
    })),
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   Conversation oversight
   ──────────────────────────────────────────────────────────────────────────── */

export type AdminConversationRow = {
  id: string;
  studentName: string;
  teacherName: string;
  messageCount: number;
  blockedCount: number;
  /** ISO UTC of the newest DELIVERED message, or null. */
  lastMessageAt: string | null;
  source: "booking" | "custom_request" | "order";
};

/**
 * Every message on one thread, as a correlated subquery.
 *
 * A join plus a GROUP BY would work too, but it would mean grouping by every
 * selected column of three tables, and one forgotten column there turns a row
 * per conversation into a row per message with nothing visibly failing. The
 * same reasoning `adminLessons` records for its seat count.
 */
const messageCountSql = sql<number>`(
  select count(*)::int from ${messages}
   where ${messages.conversationId} = ${conversations.id}
)`;

const blockedCountSql = sql<number>`(
  select count(*)::int from ${messages}
   where ${messages.conversationId} = ${conversations.id}
     and ${messages.blocked} = true
)`;

const DEFAULT_SEARCH_LIMIT = 50;

/**
 * Finds a conversation by who is in it, or by something said in it.
 *
 * ILIKE rather than full text search, deliberately. This is an oversight tool
 * over a few thousand rows that somebody opens when a parent has rung up about
 * a specific teacher, not a search product, and a tsvector column plus a GIN
 * index plus a query parser is three moving parts to maintain for a screen that
 * will be opened a handful of times a week.
 *
 * The body match is an EXISTS rather than a join so that one conversation
 * containing four matching messages comes back once. It searches blocked bodies
 * too: an admin looking for the phone number somebody tried to send is looking
 * for exactly the message the filter held back.
 */
export async function searchConversations(input: {
  q?: string;
  onlyBlocked?: boolean;
  limit?: number;
}): Promise<AdminConversationRow[]> {
  const db = getDb();
  if (!db) return [];

  const student = alias(userTable, "conversation_student");

  const filters: SQL[] = [];

  const q = (input.q ?? "").trim();
  if (q) {
    /* Escaped, because `%` and `_` are wildcards in LIKE and a search for
       "100%" should not quietly match everything. */
    const needle = `%${q.replace(/([\\%_])/g, "\\$1")}%`;
    const bodyMatch = sql`exists (
      select 1 from ${messages}
       where ${messages.conversationId} = ${conversations.id}
         and ${messages.body} ilike ${needle}
    )`;

    const match = or(
      ilike(student.name, needle),
      ilike(student.email, needle),
      ilike(teacherProfiles.displayName, needle),
      bodyMatch,
    );
    if (match) filters.push(match);
  }

  if (input.onlyBlocked) {
    filters.push(sql`${blockedCountSql} > 0`);
  }

  const rows = await db
    .select({
      id: conversations.id,
      source: conversations.source,
      lastMessageAt: conversations.lastMessageAt,
      studentName: student.name,
      teacherName: teacherProfiles.displayName,
      messageCount: messageCountSql,
      blockedCount: blockedCountSql,
    })
    .from(conversations)
    .leftJoin(student, eq(student.id, conversations.studentId))
    .leftJoin(teacherProfiles, eq(teacherProfiles.id, conversations.teacherProfileId))
    .where(filters.length > 0 ? and(...filters) : undefined)
    /* Threads with no delivered message at all sort last rather than first,
       which is what `nulls last` buys: a conversation that only ever carried a
       blocked message is worth finding, but it is not the most recent thing
       that happened. */
    .orderBy(sql`${conversations.lastMessageAt} desc nulls last`, desc(conversations.createdAt))
    .limit(Math.min(Math.max(Math.trunc(input.limit ?? DEFAULT_SEARCH_LIMIT), 1), MAX_ROWS));

  return rows.map((row) => ({
    id: row.id,
    studentName: row.studentName ?? NOBODY,
    teacherName: row.teacherName ?? "Teacher no longer on file",
    messageCount: row.messageCount ?? 0,
    blockedCount: row.blockedCount ?? 0,
    lastMessageAt: row.lastMessageAt?.toISOString() ?? null,
    source: row.source as "booking" | "custom_request" | "order",
  }));
}

/**
 * One conversation, read-only, blocked messages included.
 *
 * This is `threadForViewer` with an admin viewer and nothing else, so the
 * blocked-message rule has exactly one implementation: that function returns a
 * blocked message when the viewer sent it or the viewer is an admin, and this
 * is the second half of that sentence. Re-querying the messages here would make
 * it two implementations, and the day one of them gained a filter the other did
 * not, an adult would be reading a child's thread through a different lens than
 * anyone intended.
 *
 * ── Why the real admin's id is deliberately NOT passed ───────────────────────
 *
 * `participationFor` tests roles in order of closeness to the row, so an admin
 * who is also this conversation's student or teacher reads as that participant.
 * That is exactly right on /account and /teacher: their own thread, with their
 * own composer, rather than a moderation view of it. It is exactly wrong here.
 * A participant does not see the other side's held-back messages, so an admin
 * who happened to be in the thread would open the oversight screen and find
 * content quietly missing from it, with nothing on the page to say so.
 *
 * The observer below matches no row in `user`, so the admin branch always wins
 * and this screen always shows everything. Who actually looked is recorded by
 * the page's own `audit()` call, from the real session, which is where that
 * fact belongs.
 */
const OBSERVER: ChatViewer = { id: "", isAdmin: true };

export async function adminConversation(id: string): Promise<ThreadView | null> {
  if (!isUuid(id)) return null;
  return threadForViewer(id, OBSERVER);
}

/**
 * The `conversation.viewed` row, written wherever an admin reads a thread.
 *
 * `/privacy` tells students and parents, on a public and indexed page, that
 * every time an administrator opens a conversation that is recorded. A promise
 * made there has to be true on EVERY path that serves an admin a thread, and the
 * oversight page is not the only one: `GET /api/chat/conversations/<id>` hands
 * `getCurrentUser()` straight to `threadForViewer`, which gives an admin the
 * observer role on any conversation and drops the blocked-message filter. That
 * is a plain GET with no page in front of it, and it is precisely the route a
 * curious or compromised admin account would take.
 *
 * So the write lives here, next to the read, and both callers use it rather than
 * each remembering. The default request scope, so the admin's ip and user agent
 * land on the row: this is an adult reading a child's messages, and who and from
 * where is exactly what the record is for. `audit()` never throws, so a logging
 * failure cannot take a page down.
 */
export async function auditConversationView(input: {
  adminId: string;
  thread: Pick<ThreadView, "conversationId" | "studentName" | "teacherName" | "messages">;
  /** Which door they came through, so an unusual pattern is visible in the log. */
  via: "oversight" | "api";
}): Promise<void> {
  await audit({
    /* An administrator, and since S13 that means a row in `admin_users` rather
       than in `user`. The oversight page gets `input.adminId` from
       `requireAdmin()`, and the API route's own admin branch can no longer fire
       at all now that a public session cannot be one; either way the id this
       function is handed is an admin id and nothing else, which is why the kind
       is fixed here rather than passed in. Filing it as `"user"` would point a
       safeguarding record at whichever student shares that id in `user`, which
       is the exact mistake `AuditActor` exists to make hard to write. */
    actor: { kind: "admin", id: input.adminId },
    action: "conversation.viewed",
    entityType: "conversation",
    entityId: input.thread.conversationId,
    detail: {
      studentName: input.thread.studentName,
      teacherName: input.thread.teacherName,
      messages: input.thread.messages.length,
      via: input.via,
    },
  });
}
