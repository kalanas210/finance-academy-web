import "server-only";
import { and, asc, eq, gte, lte } from "drizzle-orm";

import type { AvailabilityResponse } from "@/lib/booking/api-types";
import { busyIntervals } from "@/lib/booking/holds";
import {
  generateTeacherSlots,
  isValidTimezone,
  MAX_HORIZON_DAYS,
  normalisePolicy,
  serialiseSlotMap,
  slotCounts,
  slotWindow,
  type DateException,
  type SlotPolicy,
  type WeeklyRule,
} from "@/lib/booking/slots";
import { getDb } from "@/lib/db";
import {
  availabilityExceptions,
  availabilityRules,
  teacherProfiles,
  type AvailabilityException,
  type AvailabilityRule,
} from "@/lib/db/schema";
import { bookableGig, isUuid } from "@/lib/teacher-queries";

/**
 * Every database read behind the slot engine.
 *
 * The engine itself is pure and knows nothing about Postgres, so this module is
 * the only place a teacher's hours are actually fetched. The public availability
 * route, the checkout re-validation and the teacher's own editor all read
 * through here, which is what makes "when is this teacher free" one answer
 * rather than three that drift apart.
 *
 * Occupancy is deliberately NOT read here. `busyIntervals` in the holds module
 * is the single definition of "this teacher is not free then", and it reads
 * booking_holds rather than bookings, so a checkout that has started but not
 * paid already blocks the slot.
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

/**
 * THE shared slot read.
 *
 * Called by the public availability route and by startCheckout, so the grid a
 * student is shown and the grid the server validates a payment against are the
 * same object built the same way. A browser cannot invent a time, because the
 * time it sends is checked against this.
 *
 * Returns null when the gig is missing, not live, or its teacher is not
 * publicly visible. It does not refuse a group gig: the caller decides, so a
 * group gig can still answer "booking opens soon" rather than a 404.
 */
export async function slotsForGig(input: {
  gigId: string;
  studentTimezone: string;
  now?: Date;
}): Promise<AvailabilityResponse | null> {
  const found = await bookableGig(input.gigId);
  if (!found) return null;

  const now = input.now ?? new Date();

  /*
   * The exception window is bounded by the hard ceiling rather than by this
   * teacher's own horizon, because the horizon is only known once the profile
   * has been read and a second round trip to save a few rows is a bad trade.
   * Erring long is the safe direction: an exception past the horizon is simply
   * never reached, while one that falls short would leave a blocked day open.
   */
  const config = await availabilityFor(found.teacher.id, {
    from: utcDayKey(new Date(now.getTime() - MS_PER_DAY)),
    to: utcDayKey(new Date(now.getTime() + (MAX_HORIZON_DAYS + 3) * MS_PER_DAY)),
  });
  if (!config) return null;

  /* The routes answer 400 on a zone Intl does not know. If one still arrives,
     showing the teacher's own clock is the least confusing fallback, and the
     instants are identical either way. */
  const studentTimezone = isValidTimezone(input.studentTimezone)
    ? input.studentTimezone.trim()
    : config.profile.timezone;

  const { earliest, latest } = slotWindow(config.policy, now);
  /* A day of padding at each end, so a hold that starts just outside the window
     but overlaps a slot just inside it is still seen as busy. */
  const busy = await busyIntervals(
    found.teacher.id,
    new Date(earliest.getTime() - MS_PER_DAY),
    new Date(latest.getTime() + MS_PER_DAY),
  );

  const map = generateTeacherSlots({
    teacherTimezone: config.profile.timezone,
    studentTimezone,
    rules: config.rules,
    exceptions: config.exceptions,
    busy,
    durationMinutes: found.gig.durationMinutes,
    policy: config.policy,
    now,
  });

  return {
    gigId: found.gig.id,
    teacherProfileId: found.teacher.id,
    teacherSlug: found.teacher.slug,
    teacherName: found.teacher.displayName,
    teacherTimezone: config.profile.timezone,
    studentTimezone,
    durationMinutes: found.gig.durationMinutes,
    gigType: found.gig.type,
    policy: config.policy,
    days: serialiseSlotMap(map),
    counts: slotCounts(map),
    generatedAt: now.toISOString(),
  };
}
