import { fromZonedTime } from "date-fns-tz";

import {
  fallbackTimezoneFor,
  isValidTimezone,
  zonedParts,
  zonedWeekday,
} from "@/lib/booking/timezones";

/**
 * The slot engine.
 *
 * This is the only definition in the codebase of what a bookable start is. The
 * grid a student sees, the re-validation the checkout route runs before it
 * takes any money, and the preview in the teacher's availability editor all
 * come out of `generateTeacherSlots`, so a browser can never submit a time the
 * grid did not offer.
 *
 * Pure on purpose: no server-only, no next/*, no Drizzle. Every database read
 * happens in availability-queries.ts and is handed in. That is what lets
 * `npm run check:slots` exercise daylight saving, midnight-crossing windows and
 * exception precedence directly, with no database and no server.
 *
 * Three things in here are load-bearing correctness rather than style, and all
 * three are easy to lose in a rewrite:
 *
 *  - The midday anchor. Deriving a date's weekday by building its local
 *    midnight is wrong in any zone whose daylight saving transition happens at
 *    00:00, because that midnight either does not exist or happens twice, the
 *    conversion resolves it to the wrong instant, and the weekday can come back
 *    as the previous day. Midday is never inside a transition gap in any IANA
 *    zone, so `weekdayFor` anchors there.
 *
 *  - Padding the horizon by a day at each end. Candidates are emitted against
 *    the teacher's calendar days but grouped by the student's, and the two
 *    zones can be 26 hours apart, so a teacher's day N slot lands on a
 *    student's day N-1 or N+1. Without the padding the first and last visible
 *    days quietly lose slots.
 *
 *  - Every candidate is built from a wall-clock string, never by adding
 *    minutes to a base instant. Adding minutes to an instant walks straight
 *    through a daylight saving offset change and lands an hour off the clock
 *    the teacher actually wrote down.
 *
 * Availability is stored as minutes from local midnight rather than as times,
 * which is what makes a window crossing midnight simply an end past 1440. A
 * candidate minute at or past 1440 is built from the NEXT calendar day's
 * wall-clock string, for the same reason as above.
 */

export type Period = "Morning" | "Afternoon" | "Evening";

export type Slot = {
  /** Slot start as an ISO UTC instant. The only value the server ever books on. */
  start: string;
  /** Slot end as an ISO UTC instant. Always start + durationMinutes. */
  end: string;
  /** "5:30 PM", already in the student's zone. */
  label: string;
  period: Period;
};

/** yyyy-MM-dd in the STUDENT's zone -> the slots falling on that local day. */
export type SlotMap = Map<string, Slot[]>;

export type WeeklyRule = {
  /** 0 Sunday .. 6 Saturday, matching Date#getDay and availability_rules.weekday. */
  weekday: number;
  /** Minutes from local midnight, 0..1439. */
  startMinute: number;
  /** Exclusive. May exceed 1440 for a window crossing midnight; capped at 2880. */
  endMinute: number;
  /** The IANA zone these minutes are expressed in (availability_rules.timezone). */
  timezone: string;
};

export type DateException = {
  /** yyyy-MM-dd, read in the teacher profile's zone. */
  date: string;
  kind: "block" | "override";
  /** Null on a whole-day block. */
  startMinute: number | null;
  endMinute: number | null;
};

export type BusyInterval = { start: Date; end: Date };

export type SlotPolicy = {
  /** teacher_profiles.min_notice_hours */
  minNoticeHours: number;
  /** teacher_profiles.booking_horizon_days */
  horizonDays: number;
  /** teacher_profiles.slot_step_minutes */
  stepMinutes: number;
};

export type SlotEngineInput = {
  /** teacher_profiles.timezone. Interprets exception dates and override windows. */
  teacherTimezone: string;
  /** The zone the returned day keys and labels are expressed in. */
  studentTimezone: string;
  rules: WeeklyRule[];
  exceptions: DateException[];
  /** [start, end) UTC intervals that are already taken. */
  busy: BusyInterval[];
  durationMinutes: number;
  policy: SlotPolicy;
  now: Date;
};

/* Re-exported so the engine stays the single import for everything a caller
   needs to talk about a slot. The implementations live with the zone list,
   because knowing which zones exist and knowing what a clock in one says are
   the same piece of knowledge. */
export { fallbackTimezoneFor, isValidTimezone };

/* ────────────────────────────────────────────────────────────────────────────
   Limits

   The database columns behind these are plain integers with no CHECK
   constraint, so one bad row could otherwise ask the engine for a million
   slots. Every value read from the database goes through normalisePolicy or
   normaliseRules before it reaches the generator.
   ──────────────────────────────────────────────────────────────────────────── */

/** { minNoticeHours: 12, horizonDays: 60, stepMinutes: 30 }, the legacy constants. */
export const DEFAULT_SLOT_POLICY: SlotPolicy = {
  minNoticeHours: 12,
  horizonDays: 60,
  stepMinutes: 30,
};

/** Hard ceilings the engine clamps to, so one bad row cannot generate a million slots. */
export const MAX_HORIZON_DAYS: number = 180;
export const MIN_STEP_MINUTES: number = 5;
export const MAX_RULE_END_MINUTE: number = 2880;

/** A step longer than a day would emit at most one candidate per window anyway. */
const MAX_STEP_MINUTES = 1440;

/** A year of notice already means nothing inside a 180 day horizon. */
const MAX_NOTICE_HOURS = 24 * 365;

/** No single lesson runs longer than a day. */
const MAX_DURATION_MINUTES = 1440;

const MINUTES_PER_DAY = 1440;
const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

/* ────────────────────────────────────────────────────────────────────────────
   Small helpers
   ──────────────────────────────────────────────────────────────────────────── */

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function isRealDate(value: unknown): value is Date {
  return value instanceof Date && !Number.isNaN(value.getTime());
}

const DAY_KEY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseDayKey(key: string): { year: number; month: number; day: number } | null {
  const match = DAY_KEY_PATTERN.exec(key);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

/** The UTC calendar date of an instant. UTC has no daylight saving, so this
    enumeration can never produce a duplicate or a skipped day key. */
function utcDayKey(instant: Date): string {
  return instant.toISOString().slice(0, 10);
}

/** A day key `days` calendar days after `key`. Done in UTC for the same reason. */
function shiftDayKey(key: string, days: number): string {
  const parsed = parseDayKey(key);
  if (!parsed) return key;
  return utcDayKey(new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day + days)));
}

/** Whole days between two day keys, `a` minus `b`. */
function dayKeyDifference(a: string, b: string): number {
  const left = parseDayKey(a);
  const right = parseDayKey(b);
  if (!left || !right) return 0;
  const leftMs = Date.UTC(left.year, left.month - 1, left.day);
  const rightMs = Date.UTC(right.year, right.month - 1, right.day);
  return Math.round((leftMs - rightMs) / MS_PER_DAY);
}

/**
 * The weekday of a calendar date, resolved in a given zone.
 *
 * The midday anchor is the whole point: 12:00 exists exactly once on every day
 * in every IANA zone, so the round trip out to an instant and back cannot land
 * on the neighbouring date the way local midnight can.
 */
function weekdayFor(dayKey: string, zone: string): number {
  const anchor = fromZonedTime(`${dayKey}T12:00:00`, zone);
  if (!isRealDate(anchor)) return -1;
  return zonedWeekday(anchor, zone);
}

/**
 * The instant of `minute` minutes past local midnight on `dayKey`, in `zone`.
 *
 * Built from a wall-clock string, never by adding minutes to a base instant.
 * A minute at or past 1440 belongs to the next calendar day: that is what a
 * window crossing midnight means, and rolling the day key over is the only way
 * to get the right side of a daylight saving change.
 *
 * Returns the instant a real clock reaches. On a spring-forward day the hour
 * between the old and new offset does not exist, and the conversion resolves
 * such a time to the instant the clock actually jumps to. Two candidates can
 * therefore collide on one instant, which is why the caller de-duplicates.
 */
function instantFor(dayKey: string, minute: number, zone: string): Date | null {
  const dayOffset = Math.floor(minute / MINUTES_PER_DAY);
  const key = dayOffset === 0 ? dayKey : shiftDayKey(dayKey, dayOffset);
  const inDay = minute - dayOffset * MINUTES_PER_DAY;
  const stamp = `${key}T${pad2(Math.floor(inDay / 60))}:${pad2(inDay % 60)}:00`;
  const instant = fromZonedTime(stamp, zone);
  return isRealDate(instant) ? instant : null;
}

/**
 * An instant expressed as minutes past `dayKey`'s local midnight in `zone`.
 *
 * Read out of the zone's own wall clock rather than by subtracting timestamps,
 * so a daylight saving change between midnight and the instant does not shift
 * the answer by an hour. Days either side of `dayKey` come back as negative
 * minutes or minutes past 1440, which is the same convention the windows use.
 */
function wallMinutesOn(instant: Date, dayKey: string, zone: string): number {
  const parts = zonedParts(instant, zone);
  const localKey = `${String(parts.year).padStart(4, "0")}-${pad2(parts.month)}-${pad2(parts.day)}`;
  return (
    dayKeyDifference(localKey, dayKey) * MINUTES_PER_DAY + parts.hour * 60 + parts.minute
  );
}

type Range = { start: number; end: number };

function mergeRanges(ranges: Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start || a.end - b.end);
  const out: Range[] = [];
  for (const range of sorted) {
    const last = out.length > 0 ? out[out.length - 1] : undefined;
    /* `<=` rather than `<`: two windows that touch at 10:00 are one window, and
       leaving the seam in would drop every candidate that straddles it. */
    if (last && range.start <= last.end) {
      last.end = Math.max(last.end, range.end);
      continue;
    }
    out.push({ start: range.start, end: range.end });
  }
  return out;
}

/** Removes `holes` from `range`, which can split one window into two. */
function subtractRanges(range: Range, holes: Range[]): Range[] {
  let pieces: Range[] = [{ start: range.start, end: range.end }];
  for (const hole of holes) {
    if (hole.end <= hole.start) continue;
    const next: Range[] = [];
    for (const piece of pieces) {
      if (hole.end <= piece.start || hole.start >= piece.end) {
        next.push(piece);
        continue;
      }
      if (hole.start > piece.start) next.push({ start: piece.start, end: hole.start });
      if (hole.end < piece.end) next.push({ start: hole.end, end: piece.end });
    }
    pieces = next;
  }
  return pieces;
}

function periodOf(hour: number): Period {
  if (hour < 12) return "Morning";
  if (hour < 17) return "Afternoon";
  return "Evening";
}

/** "5:30 PM" from a 24 hour clock reading, matching date-fns' "h:mm a". */
function clockLabel(hour: number, minute: number): string {
  const suffix = hour < 12 ? "AM" : "PM";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${pad2(minute)} ${suffix}`;
}

/* ────────────────────────────────────────────────────────────────────────────
   Normalisation
   ──────────────────────────────────────────────────────────────────────────── */

/** Clamps a policy read from the database into the safe ranges above. */
export function normalisePolicy(policy: Partial<SlotPolicy> | null | undefined): SlotPolicy {
  const notice = Number(policy?.minNoticeHours);
  const horizon = Number(policy?.horizonDays);
  const step = Number(policy?.stepMinutes);
  return {
    minNoticeHours: Number.isFinite(notice)
      ? clamp(notice, 0, MAX_NOTICE_HOURS)
      : DEFAULT_SLOT_POLICY.minNoticeHours,
    horizonDays: Number.isFinite(horizon)
      ? clamp(Math.round(horizon), 1, MAX_HORIZON_DAYS)
      : DEFAULT_SLOT_POLICY.horizonDays,
    stepMinutes: Number.isFinite(step)
      ? clamp(Math.round(step), MIN_STEP_MINUTES, MAX_STEP_MINUTES)
      : DEFAULT_SLOT_POLICY.stepMinutes,
  };
}

/** Drops malformed rules, clamps minutes, and merges overlaps per (weekday, timezone). */
export function normaliseRules(rules: WeeklyRule[]): WeeklyRule[] {
  const groups = new Map<string, { weekday: number; timezone: string; ranges: Range[] }>();

  for (const rule of rules ?? []) {
    if (!rule) continue;

    const weekday = Number(rule.weekday);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) continue;

    const timezone = typeof rule.timezone === "string" ? rule.timezone.trim() : "";
    /* A rule whose zone Intl does not know cannot be turned into an instant at
       all, so it is dropped rather than silently reinterpreted in some other
       zone, which would move a teacher's hours without telling anyone. */
    if (!isValidTimezone(timezone)) continue;

    const rawStart = Number(rule.startMinute);
    const rawEnd = Number(rule.endMinute);
    if (!Number.isFinite(rawStart) || !Number.isFinite(rawEnd)) continue;

    const startMinute = clamp(Math.round(rawStart), 0, MINUTES_PER_DAY - 1);
    const endMinute = clamp(Math.round(rawEnd), 1, MAX_RULE_END_MINUTE);
    if (endMinute <= startMinute) continue;

    const key = `${weekday}|${timezone}`;
    const group = groups.get(key) ?? { weekday, timezone, ranges: [] };
    group.ranges.push({ start: startMinute, end: endMinute });
    groups.set(key, group);
  }

  const out: WeeklyRule[] = [];
  for (const group of groups.values()) {
    for (const range of mergeRanges(group.ranges)) {
      out.push({
        weekday: group.weekday,
        startMinute: range.start,
        endMinute: range.end,
        timezone: group.timezone,
      });
    }
  }
  out.sort(
    (a, b) =>
      a.weekday - b.weekday ||
      a.startMinute - b.startMinute ||
      a.timezone.localeCompare(b.timezone),
  );
  return out;
}

/* ────────────────────────────────────────────────────────────────────────────
   The window
   ──────────────────────────────────────────────────────────────────────────── */

/** The [earliest, latest] instant window implied by the policy and `now`. */
export function slotWindow(policy: SlotPolicy, now: Date): { earliest: Date; latest: Date } {
  const safe = normalisePolicy(policy);
  const base = isRealDate(now) ? now.getTime() : Date.now();
  return {
    earliest: new Date(base + safe.minNoticeHours * MS_PER_HOUR),
    latest: new Date(base + safe.horizonDays * MS_PER_DAY),
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   Exceptions

   Precedence, exactly as frozen in the contract:
     1. any whole-day block closes the day outright, overrides included,
     2. otherwise override windows REPLACE the weekly rules for that date,
     3. otherwise the weekly rules for that weekday,
     4. then every partial block is subtracted from whatever survived,
     5. then step and duration, then notice and horizon, then busy.
   ──────────────────────────────────────────────────────────────────────────── */

type DayExceptions = {
  /** A whole-day block. Nothing else on the day matters. */
  closed: boolean;
  /** Override windows in the teacher profile's zone. Empty when there are none. */
  overrides: Range[];
  /** Partial blocks in the teacher profile's zone. */
  blocks: Range[];
};

function indexExceptions(exceptions: DateException[]): Map<string, DayExceptions> {
  const byDate = new Map<string, DayExceptions>();

  for (const exception of exceptions ?? []) {
    if (!exception || typeof exception.date !== "string") continue;
    const date = exception.date.slice(0, 10);
    if (!parseDayKey(date)) continue;

    const day = byDate.get(date) ?? { closed: false, overrides: [], blocks: [] };
    byDate.set(date, day);

    const hasStart = exception.startMinute !== null && exception.startMinute !== undefined;
    const hasEnd = exception.endMinute !== null && exception.endMinute !== undefined;

    if (exception.kind === "block") {
      /* Null start is the schema's whole-day block. A teacher who blocked a day
         and forgot a stale override on it expects the day off, so this beats
         everything, including the override below. */
      if (!hasStart) {
        day.closed = true;
        continue;
      }
      if (!hasEnd) {
        console.warn(`[slots] ignoring block on ${date} with a start but no end`);
        continue;
      }
    } else if (exception.kind === "override") {
      if (!hasStart || !hasEnd) {
        /* Deliberately not treated as a closure: an override with no window is
           a broken row, and silently taking the day away from a teacher who
           was trying to ADD hours is the worst possible reading of it. */
        console.warn(`[slots] ignoring override on ${date} with no window`);
        continue;
      }
    } else {
      continue;
    }

    const start = Number(exception.startMinute);
    const end = Number(exception.endMinute);
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    const range = {
      start: clamp(Math.round(start), 0, MINUTES_PER_DAY - 1),
      end: clamp(Math.round(end), 1, MAX_RULE_END_MINUTE),
    };
    if (range.end <= range.start) continue;

    if (exception.kind === "block") day.blocks.push(range);
    else day.overrides.push(range);
  }

  for (const day of byDate.values()) {
    day.overrides = mergeRanges(day.overrides);
    day.blocks = mergeRanges(day.blocks);
  }
  return byDate;
}

/* ────────────────────────────────────────────────────────────────────────────
   The generator
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Every bookable start over the horizon, grouped by the student's calendar day.
 *
 * Precedence per date: whole-day block wins; else override windows replace the
 * weekly rules entirely; else the weekly rules for that weekday; then partial
 * blocks are subtracted; then step/duration; then min notice and horizon; then
 * busy intervals.
 */
export function generateTeacherSlots(input: SlotEngineInput): SlotMap {
  const byDay: SlotMap = new Map();

  const now = isRealDate(input.now) ? input.now : new Date();
  const policy = normalisePolicy(input.policy);

  /* Fail closed rather than clamping. A duration outside the range is a broken
     gig row, and clamping it would offer a slot for a shorter lesson than the
     hold is about to reserve, which is how you overbook a teacher. No slots is
     the honest answer to a question that does not make sense. */
  const rawDuration = Number(input.durationMinutes);
  if (!Number.isFinite(rawDuration) || rawDuration <= 0 || rawDuration > MAX_DURATION_MINUTES) {
    return byDay;
  }
  const durationMinutes = Math.round(rawDuration);

  /* A profile zone this app cannot read is a data problem, not a reason to
     reinterpret a teacher's hours somewhere else, but the engine still has to
     answer. UTC is the neutral choice and the exceptions read the same way in
     it, which at worst shows no slots rather than the wrong ones. */
  const teacherTimezone = isValidTimezone(input.teacherTimezone)
    ? input.teacherTimezone.trim()
    : "UTC";
  /* The routes validate the student's zone and answer 400 on a bad one. If a
     bad one still arrives, showing the teacher's own clock is the least
     confusing fallback: the instants are identical either way. */
  const studentTimezone = isValidTimezone(input.studentTimezone)
    ? input.studentTimezone.trim()
    : teacherTimezone;

  const rules = normaliseRules(input.rules ?? []);
  const exceptions = indexExceptions(input.exceptions ?? []);
  /* Reduced to plain numbers once, because the overlap test below runs for
     every surviving candidate against every interval. */
  const busy = (input.busy ?? [])
    .filter(
      (interval) =>
        interval &&
        isRealDate(interval.start) &&
        isRealDate(interval.end) &&
        interval.end > interval.start,
    )
    .map((interval) => ({ start: interval.start.getTime(), end: interval.end.getTime() }));

  const { earliest, latest } = slotWindow(policy, now);
  const earliestMs = earliest.getTime();
  const latestMs = latest.getTime();

  /*
   * Day keys are plain UTC calendar dates, and each one is interpreted as a
   * LABEL in whichever zone the rule or exception was written in. UTC is used
   * for the enumeration itself only because it has no daylight saving, so the
   * sequence can never repeat or skip a date the way iterating in a zone with
   * a transition can.
   *
   * The run is padded by a full day at each end of [now, now + horizon]. That
   * is horizonDays + 3 dates, not + 2: the closed interval already spans
   * horizonDays + 1 dates. The extra day at the far end matters for a teacher
   * ahead of UTC, whose local date at the horizon instant is one later than
   * the UTC date, and whose first hours of that day are still inside the
   * horizon and would otherwise never be generated.
   */
  const firstKey = utcDayKey(new Date(now.getTime() - MS_PER_DAY));
  const dayCount = policy.horizonDays + 3;

  /* Memoised because weekdayFor costs a zone conversion and the loop below
     asks the same (day, zone) question once per rule. */
  const weekdayCache = new Map<string, number>();
  const weekdayOn = (dayKey: string, zone: string): number => {
    const key = `${dayKey}|${zone}`;
    const cached = weekdayCache.get(key);
    if (cached !== undefined) return cached;
    const weekday = weekdayFor(dayKey, zone);
    weekdayCache.set(key, weekday);
    return weekday;
  };

  /* One instant may be reachable twice: from two rules in different zones, or
     from two wall-clock times that a spring-forward day collapses onto the
     same moment. The student must see it once. */
  const seen = new Set<number>();

  for (let index = 0; index < dayCount; index += 1) {
    const dayKey = shiftDayKey(firstKey, index);
    const day = exceptions.get(dayKey);

    if (day?.closed) continue;

    /* Windows carry the zone their minutes are written in. Overrides and blocks
       are the teacher's own calendar entries and so read in the profile zone;
       a weekly rule keeps the zone it was written in, which is what stops a
       teacher who moves country from having all their history shift. */
    let windows: { range: Range; timezone: string }[];

    if (day && day.overrides.length > 0) {
      windows = day.overrides.map((range) => ({ range, timezone: teacherTimezone }));
    } else {
      windows = [];
      for (const rule of rules) {
        if (weekdayOn(dayKey, rule.timezone) !== rule.weekday) continue;
        windows.push({
          range: { start: rule.startMinute, end: rule.endMinute },
          timezone: rule.timezone,
        });
      }
    }

    if (windows.length === 0) continue;

    /* Partial blocks are subtracted from whatever survived, whether that came
       from an override or from the weekly rules. A block in the middle of a
       window splits it in two, and the step restarts at the far edge. */
    const blocks = day?.blocks ?? [];
    /* Only needed when a window is in some other zone, which happens after a
       teacher moves country, so the conversion is done once per day rather
       than once per window. */
    const blockInstants = blocks.map((range) => ({
      start: instantFor(dayKey, range.start, teacherTimezone),
      end: instantFor(dayKey, range.end, teacherTimezone),
    }));

    for (const window of windows) {
      let holes: Range[] = [];
      if (blockInstants.length > 0) {
        if (window.timezone === teacherTimezone) {
          /* The usual case, and exact: both sides are already minutes past the
             same local midnight. */
          holes = blocks;
        } else {
          /* The teacher moved country and old rules kept their old zone. Read
             the block's real instants back as minutes on this window's clock
             rather than shifting by a fixed offset, which would be wrong on a
             transition day. */
          for (const block of blockInstants) {
            if (!block.start || !block.end) continue;
            const start = wallMinutesOn(block.start, dayKey, window.timezone);
            const end = wallMinutesOn(block.end, dayKey, window.timezone);
            if (end > start) holes.push({ start, end });
          }
          holes = mergeRanges(holes);
        }
      }

      for (const piece of subtractRanges(window.range, holes)) {
        for (
          let minute = piece.start;
          minute + durationMinutes <= piece.end;
          minute += policy.stepMinutes
        ) {
          const start = instantFor(dayKey, minute, window.timezone);
          if (!start) continue;

          const startMs = start.getTime();
          if (seen.has(startMs)) continue;
          seen.add(startMs);

          if (startMs < earliestMs || startMs > latestMs) continue;

          /* The lesson runs for real minutes, so its end is the instant plus
             the duration. The window comparison above is wall clock, which is
             what a teacher means by "I finish at nine". */
          const endMs = startMs + durationMinutes * MS_PER_MINUTE;
          /* Half open on both sides: a lesson that ends exactly when a busy
             interval begins does not clash with it. */
          if (busy.some((interval) => startMs < interval.end && endMs > interval.start)) continue;

          /* One read of the student's clock answers all three questions the
             slot needs: which of their days it falls on, what it reads as, and
             which part of their day it belongs to. */
          const parts = zonedParts(start, studentTimezone);
          const key = `${String(parts.year).padStart(4, "0")}-${pad2(parts.month)}-${pad2(parts.day)}`;
          const list = byDay.get(key);
          const slot: Slot = {
            start: start.toISOString(),
            end: new Date(endMs).toISOString(),
            label: clockLabel(parts.hour, parts.minute),
            period: periodOf(parts.hour),
          };
          if (list) list.push(slot);
          else byDay.set(key, [slot]);
        }
      }
    }
  }

  /* Candidates are emitted teacher day by teacher day, so a student east or
     west of the teacher receives them out of order. Sort both levels. */
  const sorted: SlotMap = new Map();
  for (const key of [...byDay.keys()].sort()) {
    const slots = byDay.get(key) ?? [];
    slots.sort((a, b) => a.start.localeCompare(b.start));
    sorted.set(key, slots);
  }
  return sorted;
}

/* ────────────────────────────────────────────────────────────────────────────
   Views over a generated map
   ──────────────────────────────────────────────────────────────────────────── */

/** yyyy-MM-dd -> slot count. Feeds BookingCalendar's `availability` prop unchanged. */
export function slotCounts(map: SlotMap): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of [...map.keys()].sort()) {
    out[key] = (map.get(key) ?? []).length;
  }
  return out;
}

const PERIOD_ORDER: readonly Period[] = ["Morning", "Afternoon", "Evening"];

/** A day's slots bucketed into Morning/Afternoon/Evening, empty buckets dropped. */
export function groupByPeriod(slots: Slot[]): { period: Period; slots: Slot[] }[] {
  return PERIOD_ORDER.map((period) => ({
    period,
    slots: (slots ?? []).filter((slot) => slot.period === period),
  })).filter((group) => group.slots.length > 0);
}

/** JSON-transportable form of a SlotMap, keys sorted ascending. */
export function serialiseSlotMap(map: SlotMap): Record<string, Slot[]> {
  const out: Record<string, Slot[]> = {};
  for (const key of [...map.keys()].sort()) {
    out[key] = map.get(key) ?? [];
  }
  return out;
}

/**
 * Server-side re-validation. Runs the SAME generator and tests membership, so a
 * browser can never submit a start the grid did not offer.
 *
 * Compared as instants rather than as strings: "…T05:00:00.000Z" and
 * "…T05:00Z" are the same moment and a student's browser may send either.
 */
export function isSlotBookable(input: SlotEngineInput & { startISO: string }): boolean {
  const target = new Date(input.startISO);
  if (!isRealDate(target)) return false;
  const wanted = target.getTime();

  for (const slots of generateTeacherSlots(input).values()) {
    for (const slot of slots) {
      if (Date.parse(slot.start) === wanted) return true;
    }
  }
  return false;
}

/* ────────────────────────────────────────────────────────────────────────────
   Minutes and clock strings

   The editor and the form parser talk in "HH:mm"; the database talks in
   minutes past local midnight. "24:00" is midnight at the far end of the day,
   which is 1440, and anything past that is a window crossing midnight.
   ──────────────────────────────────────────────────────────────────────────── */

const HHMM_PATTERN = /^(\d{1,2}):([0-5]\d)$/;

/** "09:00" -> 540. Null when the string is not a clock time we accept. */
export function minutesFromHHMM(value: string): number | null {
  if (typeof value !== "string") return null;
  const match = HHMM_PATTERN.exec(value.trim());
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  if (minutes < 0 || minutes > MAX_RULE_END_MINUTE) return null;
  return minutes;
}

/** 540 -> "09:00". 1440 comes back as "24:00", the way the editor writes it. */
export function hhmmFromMinutes(minute: number): string {
  const value = Number(minute);
  if (!Number.isFinite(value)) return "00:00";
  const minutes = clamp(Math.round(value), 0, MAX_RULE_END_MINUTE);
  return `${pad2(Math.floor(minutes / 60))}:${pad2(minutes % 60)}`;
}
