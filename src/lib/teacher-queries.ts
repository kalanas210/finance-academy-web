import "server-only";
import { and, asc, desc, eq, gte, inArray, lte, or, sql } from "drizzle-orm";
import { getDb, requireDb } from "@/lib/db";
import {
  adminUsers,
  teacherApplicationEvents,
  teacherDocuments,
  teacherProfiles,
  user as userTable,
} from "@/lib/db/schema";
import { slugify, type TeacherStatus } from "@/lib/teachers";

/**
 * Every read the teacher marketplace does.
 *
 * Kept in one place so the public browse, the teacher's own portal and the
 * admin queue cannot drift on what "publicly visible" means. That definition
 * lives in exactly one predicate below, and everything public goes through it.
 */

/** The only condition under which a teacher appears anywhere public. */
const publiclyVisible = and(eq(teacherProfiles.status, "approved"), eq(teacherProfiles.isLive, true));

/* ────────────────────────────────────────────────────────────────────────────
   The signed-in teacher's own profile
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * The teacher's own profile, with the reviewers' notes left behind.
 *
 * `adminNotes` is the private scratchpad a reviewer writes about this person,
 * and this row is handed to client components in the application wizard and
 * the portal. A `select()` with no column list would put that scratchpad in
 * the page's own payload, where the applicant can read it. So the columns are
 * listed, and `adminNotes` is not among them. The admin path has
 * `applicationDetail` for the full row.
 */
export async function profileForUser(userId: string) {
  const db = getDb();
  if (!db) return null;

  const [row] = await db
    .select({
      id: teacherProfiles.id,
      userId: teacherProfiles.userId,
      slug: teacherProfiles.slug,
      displayName: teacherProfiles.displayName,
      headline: teacherProfiles.headline,
      bio: teacherProfiles.bio,
      photoPath: teacherProfiles.photoPath,
      introVideoUrl: teacherProfiles.introVideoUrl,
      subjects: teacherProfiles.subjects,
      curricula: teacherProfiles.curricula,
      languages: teacherProfiles.languages,
      country: teacherProfiles.country,
      timezone: teacherProfiles.timezone,
      /* How this teacher wants their calendar offered. Selected explicitly
         because this is a named column list: leave them out and the
         availability editor renders three empty boxes and saves zeros over
         whatever the teacher had. */
      minNoticeHours: teacherProfiles.minNoticeHours,
      bookingHorizonDays: teacherProfiles.bookingHorizonDays,
      slotStepMinutes: teacherProfiles.slotStepMinutes,
      status: teacherProfiles.status,
      isLive: teacherProfiles.isLive,
      isMock: teacherProfiles.isMock,
      /* The note written TO the applicant. Deliberately included; adminNotes
         deliberately is not. */
      reviewNote: teacherProfiles.reviewNote,
      agreementAcceptedAt: teacherProfiles.agreementAcceptedAt,
      childSafetyDeclaredAt: teacherProfiles.childSafetyDeclaredAt,
      draftStep: teacherProfiles.draftStep,
      submittedAt: teacherProfiles.submittedAt,
      verifiedAt: teacherProfiles.verifiedAt,
      createdAt: teacherProfiles.createdAt,
      updatedAt: teacherProfiles.updatedAt,
    })
    .from(teacherProfiles)
    .where(eq(teacherProfiles.userId, userId))
    .limit(1);

  return row ?? null;
}

/**
 * What a teacher's own pages may see of their profile.
 *
 * Named so a client component can type its prop against it, and so adding a
 * private column to the table cannot silently widen what reaches the browser.
 */
export type ApplicationProfile = NonNullable<Awaited<ReturnType<typeof profileForUser>>>;

/** Rejects a path segment that is not a uuid before it reaches Postgres. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: string) {
  return UUID_RE.test(value);
}

export async function documentsFor(teacherProfileId: string) {
  const db = getDb();
  if (!db) return [];

  return db
    .select()
    .from(teacherDocuments)
    .where(eq(teacherDocuments.teacherProfileId, teacherProfileId))
    .orderBy(asc(teacherDocuments.createdAt));
}

/**
 * The application's timeline, with the name of whoever caused each transition.
 *
 * Two left joins against one column, and they are not a redundancy waiting to
 * be tidied back into one. `teacher_application_events.actor_id` is
 * polymorphic - see the comment on the column in schema.ts, and the longer one
 * on `audit_log.actor_id` it points at. It holds an `admin_users` id where
 * `actor_kind` is "admin" and a `user` id where it is "user", because an
 * administrator stopped being a row in `user` and one column cannot carry a
 * foreign key to two tables.
 *
 * Joining `user` alone, which is what this did until S13, therefore resolves
 * an applicant's own name and answers null for every event an ADMIN caused -
 * which is every approval, every rejection and every request for more
 * information, the entire decision half of the record. There is no error and
 * no missing row to notice, only a blank where the timeline says who decided,
 * which the admin page then renders as its "Applicant" fallback beside a
 * decision the applicant did not make. On a safeguarding record that is a
 * false answer rather than a cosmetic gap, and it is why this is worth two
 * joins.
 *
 * Neither join can duplicate an event: both are primary-key lookups and match
 * at most one row each. They are deliberately NOT narrowed by `actor_kind` as
 * well, even though that column exists and names the table. `actor_kind` is
 * nullable, and a row whose kind was never stamped - a future insert that
 * forgets it, a row restored from a pre-S13 backup - would go straight back to
 * rendering blank, which is the exact failure these joins exist to remove.
 * Matching on the id alone degrades to the old single-join behaviour instead
 * of to nothing.
 *
 * Overlap is not hypothetical and is not a problem: migration 0013 adopted
 * every pre-S13 administrator into `admin_users` KEEPING their id string, so
 * each of them matches both joins on every event they decided. Both rows
 * carry the same name, so the coalesce returns the same answer either way,
 * and it is ordered admin-first so that a decision record resolves out of the
 * decision-maker's table. `chat/admin-queries.ts` narrows its equivalent join
 * on `audit_log` by `actor_kind`; that is a defensible different trade on a
 * column the same migration backfilled exhaustively, not a divergence to
 * reconcile by making both files match.
 *
 * `actorName` stays `string | null` on purpose. Null is how a self-caused
 * event (an applicant submitting) is told apart from a reviewed one, and both
 * timelines that read this - the admin's and the applicant's own on
 * /account/teach - render their own word for it.
 *
 * `actorId` is returned beside the name so /account/teach can decide whether
 * an event was the reader's own by identity rather than by comparing display
 * names, which is what it did while the name was the only thing available. A
 * name comparison quietly reads "you" to an applicant for any reviewer who
 * happens to share their name, and it does so precisely on the events the
 * applicant did not cause. The id is polymorphic like the column it comes
 * from, so it is only ever safe to compare it against an id from a known
 * table - never to look it up.
 */
export async function eventsFor(teacherProfileId: string) {
  const db = getDb();
  if (!db) return [];

  return db
    .select({
      id: teacherApplicationEvents.id,
      fromStatus: teacherApplicationEvents.fromStatus,
      toStatus: teacherApplicationEvents.toStatus,
      note: teacherApplicationEvents.note,
      createdAt: teacherApplicationEvents.createdAt,
      actorId: teacherApplicationEvents.actorId,
      actorName: sql<string | null>`coalesce(${adminUsers.name}, ${userTable.name})`,
    })
    .from(teacherApplicationEvents)
    .leftJoin(userTable, eq(userTable.id, teacherApplicationEvents.actorId))
    .leftJoin(adminUsers, eq(adminUsers.id, teacherApplicationEvents.actorId))
    .where(eq(teacherApplicationEvents.teacherProfileId, teacherProfileId))
    .orderBy(desc(teacherApplicationEvents.createdAt));
}

/**
 * Finds a slug nobody is using.
 *
 * Two teachers can share a name, and the second one still needs a URL. The
 * loop is bounded because an unbounded one against a unique index is how a
 * request hangs forever.
 */
export async function uniqueSlug(name: string, ignoreProfileId?: string) {
  const db = requireDb();
  const base = slugify(name);

  for (let n = 0; n < 50; n++) {
    const candidate = n === 0 ? base : `${base}-${n + 1}`;
    const [taken] = await db
      .select({ id: teacherProfiles.id })
      .from(teacherProfiles)
      .where(eq(teacherProfiles.slug, candidate))
      .limit(1);

    if (!taken || taken.id === ignoreProfileId) return candidate;
  }

  /* Fifty people with the same name is not a real case, but a collision here
     would be a 500, so fall back to something that cannot collide. */
  return `${base}-${Date.now().toString(36)}`;
}

/* ────────────────────────────────────────────────────────────────────────────
   Public browse and profile
   ──────────────────────────────────────────────────────────────────────────── */

export type TeacherFilters = {
  subject?: string;
  curriculum?: string;
  language?: string;
  q?: string;
};

/**
 * The browse page.
 *
 * Filters combine: picking a subject AND a curriculum narrows to teachers who
 * have both. The keyword search spans name, headline and subjects, which is
 * what a student actually types ("Perera", "accounting", "exam technique").
 */
export async function browseTeachers(filters: TeacherFilters) {
  const db = getDb();
  if (!db) return [];

  const conditions = [publiclyVisible];

  /* jsonb containment: does this profile's subjects array contain the one
     asked for? Doing it in SQL keeps the filtering off the Node process. */
  if (filters.subject) {
    conditions.push(sql`${teacherProfiles.subjects} @> ${JSON.stringify([filters.subject])}::jsonb`);
  }
  if (filters.curriculum) {
    conditions.push(
      sql`${teacherProfiles.curricula} @> ${JSON.stringify([filters.curriculum])}::jsonb`,
    );
  }
  if (filters.language) {
    conditions.push(
      sql`${teacherProfiles.languages} @> ${JSON.stringify([filters.language])}::jsonb`,
    );
  }

  const q = filters.q?.trim();
  if (q) {
    /* ILIKE with the term escaped, so a student typing "50%" searches for a
       percent sign rather than a wildcard. */
    const term = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const keyword = or(
      sql`${teacherProfiles.displayName} ILIKE ${term}`,
      sql`coalesce(${teacherProfiles.headline}, '') ILIKE ${term}`,
      sql`${teacherProfiles.subjects}::text ILIKE ${term}`,
    );
    if (keyword) conditions.push(keyword);
  }

  return db
    .select({
      id: teacherProfiles.id,
      slug: teacherProfiles.slug,
      displayName: teacherProfiles.displayName,
      headline: teacherProfiles.headline,
      photoPath: teacherProfiles.photoPath,
      subjects: teacherProfiles.subjects,
      curricula: teacherProfiles.curricula,
      languages: teacherProfiles.languages,
      country: teacherProfiles.country,
      verifiedAt: teacherProfiles.verifiedAt,
      isMock: teacherProfiles.isMock,
    })
    .from(teacherProfiles)
    .where(and(...conditions))
    .orderBy(asc(teacherProfiles.displayName));
}

/**
 * A public profile, or null when it is not approved, not live, or not there.
 *
 * The anonymous, unauthenticated `/teachers/[slug]` reader.
 *
 * A named column list, on purpose, exactly like `profileForUser` above: this
 * query answers requests from the public internet with no session at all, so
 * whatever it selects is one accidental `console.log`, JSON-LD block or
 * opengraph-image route away from being shipped to every visitor. `.select()`
 * would also pull S7's payout columns (bank account number, SWIFT/BIC, payout
 * email) and the admin-only `adminNotes`, none of which the page renders and
 * none of which anonymous traffic should ever be one query away from. If you
 * add a private column to `teacher_profiles`, it must stay out of this list.
 *
 * S12: no longer returns a `gigs` list. `gigs` is dropped along with the old
 * gig-checkout flow; `/teachers/[slug]` no longer renders a "Lessons with X"
 * grid (a teacher's bookable lessons are now purchased, hours-first, through
 * `/courses`, with no per-teacher gig catalogue left to show here).
 */
export async function publicProfile(slug: string) {
  const db = getDb();
  if (!db) return null;

  const [profile] = await db
    .select({
      id: teacherProfiles.id,
      slug: teacherProfiles.slug,
      displayName: teacherProfiles.displayName,
      headline: teacherProfiles.headline,
      bio: teacherProfiles.bio,
      photoPath: teacherProfiles.photoPath,
      introVideoUrl: teacherProfiles.introVideoUrl,
      subjects: teacherProfiles.subjects,
      curricula: teacherProfiles.curricula,
      languages: teacherProfiles.languages,
      country: teacherProfiles.country,
      timezone: teacherProfiles.timezone,
      isMock: teacherProfiles.isMock,
      verifiedAt: teacherProfiles.verifiedAt,
    })
    .from(teacherProfiles)
    .where(and(eq(teacherProfiles.slug, slug), publiclyVisible))
    .limit(1);

  if (!profile) return null;

  return { profile };
}

/** Every slug worth prerendering or listing. */
export async function publicTeacherSlugs() {
  const db = getDb();
  if (!db) return [];

  const rows = await db
    .select({ slug: teacherProfiles.slug })
    .from(teacherProfiles)
    .where(publiclyVisible);

  return rows.map((r) => r.slug);
}

/** Everything a browse page needs to build its filter menus. */
export async function filterFacets() {
  const db = getDb();
  if (!db) return { subjects: [], curricula: [], languages: [] };

  const rows = await db
    .select({
      subjects: teacherProfiles.subjects,
      curricula: teacherProfiles.curricula,
      languages: teacherProfiles.languages,
    })
    .from(teacherProfiles)
    .where(publiclyVisible);

  const collect = (lists: string[][]) =>
    [...new Set(lists.flat())].sort((a, b) => a.localeCompare(b));

  return {
    subjects: collect(rows.map((r) => r.subjects)),
    curricula: collect(rows.map((r) => r.curricula)),
    languages: collect(rows.map((r) => r.languages)),
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   Admin
   ──────────────────────────────────────────────────────────────────────────── */

export async function applicationQueue(status?: TeacherStatus) {
  const db = getDb();
  if (!db) return [];

  const where = status
    ? and(eq(teacherProfiles.status, status))
    : /* The default view is everything that has actually been sent to us.
         Drafts are private until the applicant submits them. */
      inArray(teacherProfiles.status, ["submitted", "under_review", "needs_info", "approved", "rejected"]);

  return db
    .select({
      id: teacherProfiles.id,
      slug: teacherProfiles.slug,
      displayName: teacherProfiles.displayName,
      status: teacherProfiles.status,
      country: teacherProfiles.country,
      isMock: teacherProfiles.isMock,
      isLive: teacherProfiles.isLive,
      submittedAt: teacherProfiles.submittedAt,
      updatedAt: teacherProfiles.updatedAt,
      email: userTable.email,
    })
    .from(teacherProfiles)
    .leftJoin(userTable, eq(userTable.id, teacherProfiles.userId))
    .where(where)
    .orderBy(desc(teacherProfiles.submittedAt), desc(teacherProfiles.updatedAt));
}

export async function applicationDetail(id: string) {
  const db = getDb();
  if (!db || !isUuid(id)) return null;

  const [row] = await db
    .select({
      profile: teacherProfiles,
      email: userTable.email,
      dateOfBirth: userTable.dateOfBirth,
    })
    .from(teacherProfiles)
    .leftJoin(userTable, eq(userTable.id, teacherProfiles.userId))
    .where(eq(teacherProfiles.id, id))
    .limit(1);

  if (!row) return null;

  return {
    ...row,
    documents: await documentsFor(id),
    events: await eventsFor(id),
  };
}

/**
 * Documents whose expiry is close enough to chase.
 *
 * Anything already expired is included, because a lapsed police check is more
 * urgent than one lapsing next month, not less.
 */
export async function expiringDocuments(withinDays = 90) {
  const db = getDb();
  if (!db) return [];

  const horizon = new Date();
  horizon.setDate(horizon.getDate() + withinDays);
  const horizonDate = horizon.toISOString().slice(0, 10);

  return db
    .select({
      id: teacherDocuments.id,
      kind: teacherDocuments.kind,
      expiresAt: teacherDocuments.expiresAt,
      profileId: teacherProfiles.id,
      displayName: teacherProfiles.displayName,
      status: teacherProfiles.status,
    })
    .from(teacherDocuments)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, teacherDocuments.teacherProfileId))
    .where(
      and(
        sql`${teacherDocuments.expiresAt} is not null`,
        lte(teacherDocuments.expiresAt, horizonDate),
      ),
    )
    .orderBy(asc(teacherDocuments.expiresAt));
}

export async function documentById(id: string) {
  const db = getDb();
  if (!db || !isUuid(id)) return null;

  const [row] = await db
    .select({
      document: teacherDocuments,
      ownerUserId: teacherProfiles.userId,
    })
    .from(teacherDocuments)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, teacherDocuments.teacherProfileId))
    .where(eq(teacherDocuments.id, id))
    .limit(1);

  return row ?? null;
}

/** Counts for the admin dashboard. */
export async function adminCounts() {
  const db = getDb();
  if (!db) return { open: 0, approved: 0, mock: 0, expiring: 0 };

  const [open] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(teacherProfiles)
    .where(inArray(teacherProfiles.status, ["submitted", "under_review", "needs_info"]));

  const [approved] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(teacherProfiles)
    .where(eq(teacherProfiles.status, "approved"));

  const [mock] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(teacherProfiles)
    .where(eq(teacherProfiles.isMock, true));

  const soon = new Date();
  soon.setDate(soon.getDate() + 90);
  const [expiring] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(teacherDocuments)
    .where(
      and(
        sql`${teacherDocuments.expiresAt} is not null`,
        lte(teacherDocuments.expiresAt, soon.toISOString().slice(0, 10)),
      ),
    );

  return {
    open: open?.n ?? 0,
    approved: approved?.n ?? 0,
    mock: mock?.n ?? 0,
    expiring: expiring?.n ?? 0,
  };
}

/* Re-exported so callers importing queries do not also need drizzle-orm. */
export { and, asc, desc, eq, gte, inArray, lte, sql };
