import "server-only";
import { and, asc, eq, gte, lte } from "drizzle-orm";

import { normalisePolicy, type DateException, type SlotPolicy, type WeeklyRule } from "@/lib/booking/slots";
import { getDb } from "@/lib/db";
import {
  availabilityExceptions,
  availabilityRules,
  teacherProfiles,
  type AvailabilityException,
  type AvailabilityRule,
} from "@/lib/db/schema";
import { isUuid } from "@/lib/teacher-queries";

/**
 * Every database read behind the slot engine.
 *
 * The engine itself is pure and knows nothing about Postgres, so this module is
 * the only place a teacher's hours are actually fetched. The admin scheduler's
 * calendar overlay (`admin-scheduling-queries.ts`) and the teacher's own editor
 * both read through here, which is what makes "when is this teacher free" one
 * answer rather than two that drift apart.
 *
 * S12: `slotsForGig` (the public availability grid, `busyIntervals`-backed
 * occupancy, and its `bookableGig` lookup) is retired along with the old
 * gig-checkout flow and `gigs`/`booking_holds` themselves. Occupancy for the
 * surviving admin scheduler comes from `order_sessions`
 * (`admin-scheduling-queries.ts`'s own `teacherCalendarWindow`), not from here.
 */

const MS_PER_DAY = 86_400_000;

/** The UTC calendar date of an instant, which is how the date column is keyed. */
function utcDayKey(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

export type TeacherAvailabilityConfig = {
  profile: {
    id: string;
    slug: string;
    displayName: string;
    timezone: string;
  };
  policy: SlotPolicy;
  rules: WeeklyRule[];
  exceptions: DateException[];
};

/**
 * Config for the engine.
 *
 * Returns null when getDb() is null or the profile is missing, matching the
 * null-on-no-database habit the rest of the query layer already has.
 *
 * `includeInactive` is for the editor, which has to show a paused rule so the
 * teacher can turn it back on. The engine must never see one: an inactive rule
 * is a window the teacher has switched off, and offering it would sell a lesson
 * at a time they said they were not available.
 */
export async function availabilityFor(
  teacherProfileId: string,
  opts?: { from?: string; to?: string; includeInactive?: boolean },
): Promise<TeacherAvailabilityConfig | null> {
  const db = getDb();
  /* A path segment that is not a uuid would otherwise reach Postgres as a cast
     error rather than as a miss. */
  if (!db || !isUuid(teacherProfileId)) return null;

  const [profile] = await db
    .select({
      id: teacherProfiles.id,
      slug: teacherProfiles.slug,
      displayName: teacherProfiles.displayName,
      timezone: teacherProfiles.timezone,
      minNoticeHours: teacherProfiles.minNoticeHours,
      bookingHorizonDays: teacherProfiles.bookingHorizonDays,
      slotStepMinutes: teacherProfiles.slotStepMinutes,
    })
    .from(teacherProfiles)
    .where(eq(teacherProfiles.id, teacherProfileId))
    .limit(1);

  if (!profile) return null;

  /* The three columns have no CHECK constraint behind them, so they are clamped
     into the engine's safe ranges before anything is generated from them. */
  const policy = normalisePolicy({
    minNoticeHours: profile.minNoticeHours,
    horizonDays: profile.bookingHorizonDays,
    stepMinutes: profile.slotStepMinutes,
  });

  const ruleWhere = opts?.includeInactive
    ? eq(availabilityRules.teacherProfileId, profile.id)
    : and(
        eq(availabilityRules.teacherProfileId, profile.id),
        eq(availabilityRules.isActive, true),
      );

  const ruleRows = await db
    .select()
    .from(availabilityRules)
    .where(ruleWhere)
    .orderBy(asc(availabilityRules.weekday), asc(availabilityRules.startMinute));

  /* Exceptions are bounded rather than fetched wholesale: a teacher who has
     been on the site for two years has two years of blocked days behind them,
     and none of it can affect a slot inside the horizon. The default window is
     padded by a day at each end for the same reason the engine pads its own
     enumeration, since an exception date is read on the teacher's calendar and
     a student's calendar day can straddle two of them. */
  const from = opts?.from ?? utcDayKey(new Date(Date.now() - MS_PER_DAY));
  const to =
    opts?.to ?? utcDayKey(new Date(Date.now() + (policy.horizonDays + 2) * MS_PER_DAY));

  const exceptionRows = await db
    .select()
    .from(availabilityExceptions)
    .where(
      and(
        eq(availabilityExceptions.teacherProfileId, profile.id),
        gte(availabilityExceptions.date, from),
        lte(availabilityExceptions.date, to),
      ),
    )
    .orderBy(asc(availabilityExceptions.date));

  return {
    profile: {
      id: profile.id,
      slug: profile.slug,
      displayName: profile.displayName,
      timezone: profile.timezone,
    },
    policy,
    rules: ruleRows.map((row) => ({
      weekday: row.weekday,
      startMinute: row.startMinute,
      endMinute: row.endMinute,
      /* Each rule carries the zone it was written in, so a teacher who moves
         country does not have their whole history silently shift. */
      timezone: row.timezone,
    })),
    exceptions: exceptionRows.map((row) => ({
      date: row.date,
      kind: row.kind,
      startMinute: row.startMinute,
      endMinute: row.endMinute,
    })),
  };
}

/** Raw rows for the editor, ordered weekday then startMinute. */
export async function ruleRowsFor(teacherProfileId: string): Promise<AvailabilityRule[]> {
  const db = getDb();
  if (!db || !isUuid(teacherProfileId)) return [];

  return db
    .select()
    .from(availabilityRules)
    .where(eq(availabilityRules.teacherProfileId, teacherProfileId))
    .orderBy(asc(availabilityRules.weekday), asc(availabilityRules.startMinute));
}

/** Raw rows for the editor, from today forward, ordered by date. */
export async function exceptionRowsFor(
  teacherProfileId: string,
  from: string,
  to: string,
): Promise<AvailabilityException[]> {
  const db = getDb();
  if (!db || !isUuid(teacherProfileId)) return [];

  return db
    .select()
    .from(availabilityExceptions)
    .where(
      and(
        eq(availabilityExceptions.teacherProfileId, teacherProfileId),
        gte(availabilityExceptions.date, from),
        lte(availabilityExceptions.date, to),
      ),
    )
    .orderBy(asc(availabilityExceptions.date), asc(availabilityExceptions.startMinute));
}
