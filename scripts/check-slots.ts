/**
 * Assertions over the pure booking core.
 *
 * Run with `npm run check:slots`. It exits non-zero on the first failing
 * assertion it finds, so it is safe to wire into a pre-deploy check.
 *
 * The slot engine, the cancellation policy and the timezone helpers are pure
 * by design: no database, no server-only, no next/*. That is what lets this
 * file exercise them directly, and it is the only way to test the cases that
 * matter here, because every one of them is a date months away in a zone
 * nobody's laptop is set to.
 *
 * What it covers, and why each case exists:
 *
 *  - An Auckland teacher seen by a Colombo student. The two are 6.5 hours
 *    apart, so a Monday morning lesson in Auckland is a Sunday night lesson in
 *    Colombo. Getting this wrong shows a student a slot on the wrong day.
 *  - Both New Zealand daylight saving transitions. A teacher who says "Sundays
 *    at seven" means seven o'clock on their own clock in both halves of the
 *    year, so the UTC instant has to move by an hour, and the student's clock
 *    has to move with it.
 *  - A window that crosses midnight, on an ordinary night and on the night the
 *    clocks go forward. Availability is stored as minutes from local midnight,
 *    so 25:00 is one in the morning, and 02:00 on the night NZDT starts is a
 *    time that does not exist.
 *  - Whole-day block versus override versus weekly rule, in the exact
 *    precedence the contract froze.
 *  - The two ends of the window: minimum notice and the booking horizon, at
 *    the boundary instant rather than near it.
 *  - The padding either side of the horizon, which is invisible until a
 *    teacher's zone is far enough from UTC that a whole day goes missing.
 *
 * The reference minter is server-only, so it is loaded dynamically and the
 * npm script passes `--conditions=react-server` to make that import resolve.
 * Run this file with a bare `npx tsx` and the reference section reports itself
 * as skipped rather than failing.
 */

import {
  DEFAULT_SLOT_POLICY,
  MAX_HORIZON_DAYS,
  MAX_RULE_END_MINUTE,
  MIN_STEP_MINUTES,
  fallbackTimezoneFor,
  generateTeacherSlots,
  groupByPeriod,
  hhmmFromMinutes,
  isSlotBookable,
  isValidTimezone,
  minutesFromHHMM,
  normalisePolicy,
  normaliseRules,
  serialiseSlotMap,
  slotCounts,
  slotWindow,
  type SlotEngineInput,
  type SlotMap,
  type WeeklyRule,
} from "../src/lib/booking/slots";
import { FREE_WINDOW_HOURS, evaluateBookingChange, hoursUntil } from "../src/lib/booking/policy";
import { TIMEZONE_OPTIONS, formatUtcOffset, timezoneLabel } from "../src/lib/booking/timezones";
import { COMMISSION_PERCENT } from "../src/lib/money";

/* ────────────────────────────────────────────────────────────────────────────
   A very small assertion kit
   ──────────────────────────────────────────────────────────────────────────── */

let passed = 0;
const failures: string[] = [];

function check(name: string, ok: boolean, detail?: string): void {
  if (ok) {
    passed += 1;
    return;
  }
  const line = detail ? `${name}\n      ${detail}` : name;
  failures.push(line);
  console.log(`  FAIL  ${line}`);
}

function equal(name: string, actual: unknown, expected: unknown): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  check(name, a === b, a === b ? undefined : `expected ${b}\n      actual   ${a}`);
}

function section(title: string): void {
  console.log(`\n${title}`);
}

/* ────────────────────────────────────────────────────────────────────────────
   Fixtures
   ──────────────────────────────────────────────────────────────────────────── */

const AKL = "Pacific/Auckland";
const CMB = "Asia/Colombo";
const LAX = "America/Los_Angeles";

/** Throws on a typo in this file rather than quietly testing minute zero. */
function mins(hhmm: string): number {
  const value = minutesFromHHMM(hhmm);
  if (value === null) throw new Error(`check-slots: "${hhmm}" is not a clock time`);
  return value;
}

function rule(weekday: number, start: string, end: string, timezone = AKL): WeeklyRule {
  return { weekday, startMinute: mins(start), endMinute: mins(end), timezone };
}

function engine(overrides: Partial<SlotEngineInput> & Pick<SlotEngineInput, "now">): SlotEngineInput {
  return {
    teacherTimezone: AKL,
    studentTimezone: AKL,
    rules: [],
    exceptions: [],
    busy: [],
    durationMinutes: 60,
    policy: { minNoticeHours: 0, horizonDays: 30, stepMinutes: 30 },
    ...overrides,
  };
}

function allSlots(map: SlotMap) {
  return [...map.values()].flat();
}

function starts(map: SlotMap): string[] {
  return allSlots(map).map((slot) => slot.start);
}

function labelsOn(map: SlotMap, day: string): string[] {
  return (map.get(day) ?? []).map((slot) => slot.label);
}

function captureWarnings<T>(fn: () => T): { value: T; warnings: string[] } {
  const original = console.warn;
  const warnings: string[] = [];
  console.warn = (...args: unknown[]) => {
    warnings.push(args.map((arg) => String(arg)).join(" "));
  };
  try {
    return { value: fn(), warnings };
  } finally {
    console.warn = original;
  }
}

/* ────────────────────────────────────────────────────────────────────────────
   1. An Auckland teacher, a Colombo student, and the day either side of
      midnight

   Auckland is 6.5 hours ahead of Colombo in July. The teacher's Monday
   05:00, 06:00 and 07:00 are the student's Sunday 22:30 and 23:30 and their
   Monday 00:30, so two of the three belong to the PREVIOUS day on the
   student's calendar. A grid that groups by the teacher's day puts all three
   on the Monday and the student books a lesson a day out.
   ──────────────────────────────────────────────────────────────────────────── */

function crossZoneDayBoundary(): void {
  section("1. Auckland teacher, Colombo student, no off-by-one near midnight");

  const map = generateTeacherSlots(
    engine({
      studentTimezone: CMB,
      rules: [rule(1, "05:00", "08:00")],
      policy: { minNoticeHours: 0, horizonDays: 30, stepMinutes: 60 },
      now: new Date("2026-07-01T00:00:00Z"),
    }),
  );

  /* Four Mondays inside the horizon, three candidates each. */
  equal("twelve slots over four Mondays", allSlots(map).length, 12);

  equal("teacher Monday 05:00 and 06:00 are the student's Sunday", labelsOn(map, "2026-07-05"), [
    "10:30 PM",
    "11:30 PM",
  ]);
  equal("teacher Monday 07:00 is the student's Monday", labelsOn(map, "2026-07-06"), ["12:30 AM"]);

  const sunday = map.get("2026-07-05") ?? [];
  equal(
    "the instants are the teacher's 05:00 and 06:00 NZST",
    sunday.map((slot) => slot.start),
    ["2026-07-05T17:00:00.000Z", "2026-07-05T18:00:00.000Z"],
  );
  equal("a slot ends duration minutes after it starts", sunday[0]?.end, "2026-07-05T18:00:00.000Z");
  equal(
    "period follows the student's clock, not the teacher's",
    sunday.map((slot) => slot.period),
    ["Evening", "Evening"],
  );
  equal("half past midnight is Morning for the student", map.get("2026-07-06")?.[0]?.period, "Morning");

  /* The teacher's own view of the same rule: three slots, all on the Monday. */
  const teacherView = generateTeacherSlots(
    engine({
      studentTimezone: AKL,
      rules: [rule(1, "05:00", "08:00")],
      policy: { minNoticeHours: 0, horizonDays: 30, stepMinutes: 60 },
      now: new Date("2026-07-01T00:00:00Z"),
    }),
  );
  equal("the same rule is one day for the teacher", labelsOn(teacherView, "2026-07-06"), [
    "5:00 AM",
    "6:00 AM",
    "7:00 AM",
  ]);
  equal("and nothing lands on the teacher's Sunday", map.has("2026-07-05"), true);
  equal("teacher view has no Sunday", teacherView.has("2026-07-05"), false);
}

/* ────────────────────────────────────────────────────────────────────────────
   2. Both New Zealand daylight saving transitions

   NZDT starts on the last Sunday in September (27 September 2026, 02:00 to
   03:00) and ends on the first Sunday in April (5 April 2026, 03:00 back to
   02:00). A teacher who teaches Sundays at seven means seven on their own
   clock all year, so the UTC instant has to move by an hour and the label
   must not.
   ──────────────────────────────────────────────────────────────────────────── */

function daylightSaving(): void {
  section("2. New Zealand daylight saving, both directions");

  const spring = generateTeacherSlots(
    engine({
      rules: [rule(0, "19:00", "20:00")],
      policy: { minNoticeHours: 0, horizonDays: 28, stepMinutes: 60 },
      now: new Date("2026-09-14T00:00:00Z"),
    }),
  );

  equal("the clocks going forward moves the instant, not the wall clock", starts(spring), [
    "2026-09-20T07:00:00.000Z",
    "2026-09-27T06:00:00.000Z",
    "2026-10-04T06:00:00.000Z",
    "2026-10-11T06:00:00.000Z",
  ]);
  equal(
    "every Sunday still reads 7:00 PM to the teacher",
    allSlots(spring).map((slot) => slot.label),
    ["7:00 PM", "7:00 PM", "7:00 PM", "7:00 PM"],
  );
  equal(
    "and each is on its own Sunday",
    [...spring.keys()],
    ["2026-09-20", "2026-09-27", "2026-10-04", "2026-10-11"],
  );

  const autumn = generateTeacherSlots(
    engine({
      rules: [rule(0, "19:00", "20:00")],
      policy: { minNoticeHours: 0, horizonDays: 28, stepMinutes: 60 },
      now: new Date("2026-03-22T00:00:00Z"),
    }),
  );

  equal("the clocks going back moves the instant the other way", starts(autumn), [
    "2026-03-22T06:00:00.000Z",
    "2026-03-29T06:00:00.000Z",
    "2026-04-05T07:00:00.000Z",
    "2026-04-12T07:00:00.000Z",
  ]);
  equal(
    "and the teacher still reads 7:00 PM",
    allSlots(autumn).map((slot) => slot.label),
    ["7:00 PM", "7:00 PM", "7:00 PM", "7:00 PM"],
  );

  /* The point of the whole exercise: when New Zealand springs forward, a
     student in a zone with no daylight saving sees the lesson move an hour
     EARLIER on their own clock. Nothing about the teacher's rule changed. */
  const colomboView = generateTeacherSlots(
    engine({
      studentTimezone: CMB,
      rules: [rule(0, "19:00", "20:00")],
      policy: { minNoticeHours: 0, horizonDays: 28, stepMinutes: 60 },
      now: new Date("2026-09-14T00:00:00Z"),
    }),
  );
  equal("before the transition the Colombo student sees 12:30 PM", labelsOn(colomboView, "2026-09-20"), [
    "12:30 PM",
  ]);
  equal("after it they see 11:30 AM", labelsOn(colomboView, "2026-09-27"), ["11:30 AM"]);

  /*
   * The midday anchor, with a zone that actually breaks the alternative.
   *
   * Chile moves its clocks at midnight, so local midnight on Sunday 6
   * September 2026 does not exist in Santiago. Deriving that date's weekday
   * from its own midnight resolves to 23:00 on the Saturday and reports
   * Saturday, which silently deletes every Sunday rule on the one day of the
   * year the teacher is most likely to have noticed. Anchoring at midday
   * cannot: 12:00 exists exactly once on every day in every zone.
   */
  const santiago = generateTeacherSlots(
    engine({
      teacherTimezone: "America/Santiago",
      studentTimezone: "America/Santiago",
      rules: [rule(0, "10:00", "12:00", "America/Santiago")],
      policy: { minNoticeHours: 0, horizonDays: 10, stepMinutes: 60 },
      now: new Date("2026-09-01T00:00:00Z"),
    }),
  );
  equal("a Sunday whose local midnight does not exist is still a Sunday", labelsOn(santiago, "2026-09-06"), [
    "10:00 AM",
    "11:00 AM",
  ]);
  equal("on the right instants", starts(santiago), [
    "2026-09-06T13:00:00.000Z",
    "2026-09-06T14:00:00.000Z",
  ]);
}

/* ────────────────────────────────────────────────────────────────────────────
   3. Windows that cross midnight

   Availability is minutes from local midnight, so an end past 1440 is a
   window running into the next day. A candidate at or past 1440 has to be
   built from the NEXT day's wall clock, never by adding minutes to the
   window's opening instant.
   ──────────────────────────────────────────────────────────────────────────── */

function midnightCrossing(): void {
  section("3. A window that crosses midnight");

  const map = generateTeacherSlots(
    engine({
      teacherTimezone: CMB,
      studentTimezone: CMB,
      rules: [rule(5, "22:00", "25:00", CMB)],
      policy: { minNoticeHours: 0, horizonDays: 7, stepMinutes: 60 },
      now: new Date("2026-06-28T00:00:00Z"),
    }),
  );

  equal("three slots from a 22:00 to 01:00 window", allSlots(map).length, 3);
  equal("two of them are on the Friday", labelsOn(map, "2026-07-03"), ["10:00 PM", "11:00 PM"]);
  equal("and midnight belongs to the Saturday", labelsOn(map, "2026-07-04"), ["12:00 AM"]);
  equal("minute 1440 is built from the next calendar day", map.get("2026-07-04")?.[0]?.start, "2026-07-03T18:30:00.000Z");

  /* The same shape on the night the clocks go forward. 02:00 on 27 September
     2026 is a time that does not exist in Auckland: it must not appear, and
     it must not silently become a second copy of 01:00. */
  const transitionNight = generateTeacherSlots(
    engine({
      rules: [rule(6, "22:00", "29:00")],
      policy: { minNoticeHours: 0, horizonDays: 5, stepMinutes: 60 },
      now: new Date("2026-09-24T00:00:00Z"),
    }),
  );

  equal("seven wall clock candidates collapse to six real instants", allSlots(transitionNight).length, 6);
  equal("the Saturday evening is untouched", labelsOn(transitionNight, "2026-09-26"), [
    "10:00 PM",
    "11:00 PM",
  ]);
  equal("2:00 AM never existed, so it is not offered", labelsOn(transitionNight, "2026-09-27"), [
    "12:00 AM",
    "1:00 AM",
    "3:00 AM",
    "4:00 AM",
  ]);
  equal(
    "and every instant is distinct",
    new Set(starts(transitionNight)).size,
    starts(transitionNight).length,
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   4. Exception precedence

   Frozen order: a whole-day block closes the day outright, overrides replace
   the weekly rules for that date, partial blocks are subtracted from whatever
   survived, and only then does the step run.

   Every case below uses one Wednesday rule and a window narrow enough that
   only Wednesday 1 July 2026 is in play.
   ──────────────────────────────────────────────────────────────────────────── */

const EXCEPTION_NOW = new Date("2026-06-28T00:00:00Z");
const WEDNESDAY = "2026-07-01";

function exceptionPrecedence(): void {
  section("4. Whole-day block, override and partial block");

  const base = {
    rules: [rule(3, "09:00", "12:00")],
    policy: { minNoticeHours: 0, horizonDays: 7, stepMinutes: 60 },
    now: EXCEPTION_NOW,
  };

  const plain = generateTeacherSlots(engine(base));
  equal("the weekly rule alone gives three slots", labelsOn(plain, WEDNESDAY), [
    "9:00 AM",
    "10:00 AM",
    "11:00 AM",
  ]);

  const blocked = generateTeacherSlots(
    engine({
      ...base,
      exceptions: [{ date: WEDNESDAY, kind: "block", startMinute: null, endMinute: null }],
    }),
  );
  equal("a whole-day block closes the day", allSlots(blocked).length, 0);

  /* The case the schema left undefined and the contract froze: a teacher who
     blocked the day and forgot a stale override on it wanted the day off. */
  const blockedAndOverridden = generateTeacherSlots(
    engine({
      ...base,
      exceptions: [
        { date: WEDNESDAY, kind: "override", startMinute: mins("14:00"), endMinute: mins("16:00") },
        { date: WEDNESDAY, kind: "block", startMinute: null, endMinute: null },
      ],
    }),
  );
  equal("a whole-day block beats an override on the same date", allSlots(blockedAndOverridden).length, 0);

  const overridden = generateTeacherSlots(
    engine({
      ...base,
      exceptions: [
        { date: WEDNESDAY, kind: "override", startMinute: mins("14:00"), endMinute: mins("16:00") },
      ],
    }),
  );
  equal("an override REPLACES the weekly rules", labelsOn(overridden, WEDNESDAY), [
    "2:00 PM",
    "3:00 PM",
  ]);

  /* An override on a day the weekly rules leave closed opens it. */
  const openedThursday = generateTeacherSlots(
    engine({
      ...base,
      exceptions: [
        { date: "2026-07-02", kind: "override", startMinute: mins("14:00"), endMinute: mins("16:00") },
      ],
    }),
  );
  equal("an override can open a day with no weekly rule", labelsOn(openedThursday, "2026-07-02"), [
    "2:00 PM",
    "3:00 PM",
  ]);
  equal("without disturbing the Wednesday", labelsOn(openedThursday, WEDNESDAY), [
    "9:00 AM",
    "10:00 AM",
    "11:00 AM",
  ]);

  /* A partial block splits the window in two, and the step restarts at the far
     edge of the block rather than staying on the original grid. 09:00 to 13:00
     minus 09:15 to 10:15 leaves 09:00 to 09:15, too short for an hour, and
     10:15 to 13:00, which fits lessons at 10:15 and 11:15 but not 12:15. The
     quarter past is the whole point: the surviving hours are offered from the
     far edge of the block, not from the window's original 09:00 grid. */
  const split = generateTeacherSlots(
    engine({
      ...base,
      rules: [rule(3, "09:00", "13:00")],
      exceptions: [
        { date: WEDNESDAY, kind: "block", startMinute: mins("09:15"), endMinute: mins("10:15") },
      ],
    }),
  );
  equal("a partial block splits the window and re-aligns the step", labelsOn(split, WEDNESDAY), [
    "10:15 AM",
    "11:15 AM",
  ]);

  /* Step 4 of the precedence says "in every case", so a partial block bites an
     override too. */
  const overrideMinusBlock = generateTeacherSlots(
    engine({
      ...base,
      exceptions: [
        { date: WEDNESDAY, kind: "override", startMinute: mins("14:00"), endMinute: mins("18:00") },
        { date: WEDNESDAY, kind: "block", startMinute: mins("15:00"), endMinute: mins("16:00") },
      ],
    }),
  );
  equal("a partial block is subtracted from an override too", labelsOn(overrideMinusBlock, WEDNESDAY), [
    "2:00 PM",
    "4:00 PM",
    "5:00 PM",
  ]);

  /* A broken override row must not take the day away from a teacher who was
     trying to add hours to it. */
  const malformed = captureWarnings(() =>
    generateTeacherSlots(
      engine({
        ...base,
        exceptions: [{ date: WEDNESDAY, kind: "override", startMinute: mins("14:00"), endMinute: null }],
      }),
    ),
  );
  equal("an override with no end is ignored, not treated as a closure", labelsOn(malformed.value, WEDNESDAY), [
    "9:00 AM",
    "10:00 AM",
    "11:00 AM",
  ]);
  check(
    "and it says so on the console",
    malformed.warnings.some((line) => line.includes("override") && line.includes(WEDNESDAY)),
    `warnings: ${JSON.stringify(malformed.warnings)}`,
  );

  /* Busy intervals are half open: a lesson that ends exactly when a busy
     interval begins does not clash with it. */
  const withBusy = generateTeacherSlots(
    engine({
      ...base,
      busy: [{ start: new Date("2026-06-30T22:00:00Z"), end: new Date("2026-06-30T22:30:00Z") }],
    }),
  );
  equal("a busy interval removes only what it overlaps", labelsOn(withBusy, WEDNESDAY), [
    "9:00 AM",
    "11:00 AM",
  ]);
}

/* ────────────────────────────────────────────────────────────────────────────
   5. Minimum notice and the booking horizon, at the boundary
   ──────────────────────────────────────────────────────────────────────────── */

function noticeAndHorizon(): void {
  section("5. Minimum notice and the booking horizon");

  const everyDay = [0, 1, 2, 3, 4, 5, 6].map((weekday) => rule(weekday, "12:00", "13:00", "UTC"));
  const at = (minNoticeHours: number, horizonDays: number) =>
    generateTeacherSlots(
      engine({
        teacherTimezone: "UTC",
        studentTimezone: "UTC",
        rules: everyDay,
        policy: { minNoticeHours, horizonDays, stepMinutes: 60 },
        now: new Date("2026-07-01T12:00:00Z"),
      }),
    );

  const open = at(0, 5);
  equal("both boundary instants are inclusive", starts(open), [
    "2026-07-01T12:00:00.000Z",
    "2026-07-02T12:00:00.000Z",
    "2026-07-03T12:00:00.000Z",
    "2026-07-04T12:00:00.000Z",
    "2026-07-05T12:00:00.000Z",
    "2026-07-06T12:00:00.000Z",
  ]);

  equal("twelve hours notice drops today", starts(at(12, 5))[0], "2026-07-02T12:00:00.000Z");
  equal("twelve hours notice keeps five days", allSlots(at(12, 5)).length, 5);
  equal("exactly one day of notice still allows tomorrow", starts(at(24, 5))[0], "2026-07-02T12:00:00.000Z");
  equal("half an hour more of notice does not", starts(at(24.5, 5))[0], "2026-07-03T12:00:00.000Z");

  const window = slotWindow({ minNoticeHours: 12, horizonDays: 60, stepMinutes: 30 }, new Date("2026-07-01T12:00:00Z"));
  equal("slotWindow agrees with the engine", window.earliest.toISOString(), "2026-07-02T00:00:00.000Z");
  equal("and with the horizon", window.latest.toISOString(), "2026-08-30T12:00:00.000Z");

  /* The horizon is clamped, so one bad row cannot ask for a decade of slots. */
  const clamped = slotWindow({ minNoticeHours: 0, horizonDays: 9999, stepMinutes: 30 }, new Date("2026-07-01T00:00:00Z"));
  equal(
    "an absurd horizon is clamped to the ceiling",
    Math.round((clamped.latest.getTime() - Date.parse("2026-07-01T00:00:00Z")) / 86_400_000),
    MAX_HORIZON_DAYS,
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   6. The day of padding at each end of the horizon

   Candidates are emitted against the TEACHER's calendar days, enumerated as
   plain UTC dates. A teacher ahead of UTC has a local date one later than the
   UTC date at the horizon instant, and a teacher behind UTC has one earlier at
   the near end. Without a day of padding at each end, a whole teacher day
   inside the window is never generated and its slots simply vanish.
   ──────────────────────────────────────────────────────────────────────────── */

function horizonPadding(): void {
  section("6. The padding either side of the horizon");

  /* Auckland is UTC+12 in August. At the horizon instant, 31 July 13:00 UTC,
     the teacher's clock already reads 1 August, and their first hour of that
     day is inside the window. */
  const farEnd = generateTeacherSlots(
    engine({
      rules: [rule(6, "00:00", "01:00")],
      durationMinutes: 30,
      policy: { minNoticeHours: 0, horizonDays: 30, stepMinutes: 30 },
      now: new Date("2026-07-01T13:00:00Z"),
    }),
  );
  equal("five Saturdays, two slots each", allSlots(farEnd).length, 10);
  equal("the teacher's day past the UTC horizon date still appears", labelsOn(farEnd, "2026-08-01"), [
    "12:00 AM",
    "12:30 AM",
  ]);
  equal("and its instants are inside the horizon", (farEnd.get("2026-08-01") ?? []).map((s) => s.start), [
    "2026-07-31T12:00:00.000Z",
    "2026-07-31T12:30:00.000Z",
  ]);

  /* Los Angeles is UTC-7 in June. At `now`, 1 July 02:00 UTC, the teacher's
     clock still reads 30 June, and their evening is inside the window. */
  const nearEnd = generateTeacherSlots(
    engine({
      teacherTimezone: LAX,
      studentTimezone: LAX,
      rules: [rule(2, "20:00", "22:00", LAX)],
      policy: { minNoticeHours: 0, horizonDays: 1, stepMinutes: 60 },
      now: new Date("2026-07-01T02:00:00Z"),
    }),
  );
  equal("the teacher's day before the UTC start date still appears", labelsOn(nearEnd, "2026-06-30"), [
    "8:00 PM",
    "9:00 PM",
  ]);
  equal("with the right instants", starts(nearEnd), [
    "2026-07-01T03:00:00.000Z",
    "2026-07-01T04:00:00.000Z",
  ]);
}

/* ────────────────────────────────────────────────────────────────────────────
   7. Re-validation, views and normalisation
   ──────────────────────────────────────────────────────────────────────────── */

function supportingPieces(): void {
  section("7. Re-validation, views and normalisation");

  const input = engine({
    rules: [rule(3, "09:00", "12:00")],
    policy: { minNoticeHours: 0, horizonDays: 7, stepMinutes: 60 },
    now: EXCEPTION_NOW,
  });
  const map = generateTeacherSlots(input);

  check(
    "a start the grid offered is bookable",
    isSlotBookable({ ...input, startISO: "2026-06-30T21:00:00.000Z" }),
  );
  check(
    "the same instant written differently is still bookable",
    isSlotBookable({ ...input, startISO: "2026-06-30T21:00Z" }),
  );
  check(
    "a start fifteen minutes off the grid is not",
    !isSlotBookable({ ...input, startISO: "2026-06-30T21:15:00.000Z" }),
  );
  check("and neither is nonsense", !isSlotBookable({ ...input, startISO: "not a date" }));

  equal("slotCounts feeds the calendar", slotCounts(map), { "2026-07-01": 3 });
  equal("serialiseSlotMap sorts its keys", Object.keys(serialiseSlotMap(map)), ["2026-07-01"]);

  const grouped = groupByPeriod(map.get("2026-07-01") ?? []);
  equal("groupByPeriod drops empty buckets", grouped.map((group) => group.period), ["Morning"]);
  equal("and keeps every slot", grouped[0]?.slots.length, 3);

  equal("normalisePolicy defaults a missing policy", normalisePolicy(null), DEFAULT_SLOT_POLICY);
  equal(
    "normalisePolicy clamps every field",
    normalisePolicy({ minNoticeHours: -5, horizonDays: 9999, stepMinutes: 1 }),
    { minNoticeHours: 0, horizonDays: MAX_HORIZON_DAYS, stepMinutes: MIN_STEP_MINUTES },
  );
  equal(
    "normalisePolicy falls back per field, not wholesale",
    normalisePolicy({ minNoticeHours: Number.NaN, horizonDays: 0, stepMinutes: 45 }),
    { minNoticeHours: DEFAULT_SLOT_POLICY.minNoticeHours, horizonDays: 1, stepMinutes: 45 },
  );

  equal(
    "normaliseRules merges overlapping windows",
    normaliseRules([rule(1, "09:00", "11:00"), rule(1, "10:00", "12:00")]),
    [{ weekday: 1, startMinute: 540, endMinute: 720, timezone: AKL }],
  );
  equal(
    "normaliseRules merges windows that only touch",
    normaliseRules([rule(1, "09:00", "10:00"), rule(1, "10:00", "11:00")]),
    [{ weekday: 1, startMinute: 540, endMinute: 660, timezone: AKL }],
  );
  equal(
    "normaliseRules keeps zones apart",
    normaliseRules([rule(1, "09:00", "11:00"), rule(1, "10:00", "12:00", CMB)]).length,
    2,
  );
  equal(
    "normaliseRules drops malformed rows",
    normaliseRules([
      { weekday: 7, startMinute: 540, endMinute: 600, timezone: AKL },
      { weekday: -1, startMinute: 540, endMinute: 600, timezone: AKL },
      { weekday: 1, startMinute: 600, endMinute: 600, timezone: AKL },
      { weekday: 1, startMinute: 540, endMinute: 600, timezone: "Mars/Olympus" },
    ]),
    [],
  );
  equal(
    "normaliseRules clamps an end past the ceiling",
    normaliseRules([{ weekday: 1, startMinute: 0, endMinute: 99_999, timezone: AKL }])[0]?.endMinute,
    MAX_RULE_END_MINUTE,
  );

  equal("minutesFromHHMM reads a clock time", minutesFromHHMM("09:00"), 540);
  equal("minutesFromHHMM reads midnight at the far end", minutesFromHHMM("24:00"), 1440);
  equal("minutesFromHHMM reads past midnight", minutesFromHHMM("25:30"), 1530);
  equal("minutesFromHHMM refuses a short minute", minutesFromHHMM("9:5"), null);
  equal("minutesFromHHMM refuses a bad minute", minutesFromHHMM("09:60"), null);
  equal("minutesFromHHMM refuses past the ceiling", minutesFromHHMM("48:01"), null);
  equal("minutesFromHHMM refuses words", minutesFromHHMM("half nine"), null);
  equal("hhmmFromMinutes is the inverse", hhmmFromMinutes(540), "09:00");
  equal("hhmmFromMinutes writes midnight as 24:00", hhmmFromMinutes(1440), "24:00");
  equal("hhmmFromMinutes keeps going past midnight", hhmmFromMinutes(1530), "25:30");

  check("a real zone is valid", isValidTimezone(AKL));
  check("an invented one is not", !isValidTimezone("Mars/Olympus"));
  check("and neither is nothing", !isValidTimezone(""));
  equal("nz falls back to Auckland", fallbackTimezoneFor("nz"), AKL);
  equal("au falls back to Sydney", fallbackTimezoneFor("au"), "Australia/Sydney");
  equal("lk falls back to Colombo", fallbackTimezoneFor("lk"), CMB);
  equal("global falls back to UTC rather than guessing", fallbackTimezoneFor("global"), "UTC");

  const badZones = TIMEZONE_OPTIONS.filter((option) => !isValidTimezone(option.id));
  equal("every listed zone is one Intl accepts", badZones.map((option) => option.id), []);
  equal("timezoneLabel names a listed zone", timezoneLabel(AKL), "Auckland, New Zealand");
  equal("timezoneLabel copes with an unlisted one", timezoneLabel("Atlantic/Reykjavik"), "Reykjavik");
  equal(
    "the offset caption reads the real offset",
    formatUtcOffset(AKL, new Date("2026-07-01T00:00:00Z")),
    "UTC+12:00",
  );
  equal(
    "and follows daylight saving",
    formatUtcOffset(AKL, new Date("2026-12-01T00:00:00Z")),
    "UTC+13:00",
  );
  equal(
    "a half hour offset renders in full",
    formatUtcOffset(CMB, new Date("2026-07-01T00:00:00Z")),
    "UTC+05:30",
  );
}

/* ────────────────────────────────────────────────────────────────────────────
   8. The 24 hour cancellation rule
   ──────────────────────────────────────────────────────────────────────────── */

function cancellationPolicy(): void {
  section("8. The 24 hour cancellation rule");

  const now = new Date("2026-07-01T12:00:00Z");
  const hoursOut = (hours: number) => new Date(now.getTime() + hours * 3_600_000);

  const evaluate = (over: Partial<Parameters<typeof evaluateBookingChange>[0]>) =>
    evaluateBookingChange({
      now,
      startsAt: hoursOut(48),
      actor: "student",
      intent: "cancel",
      status: "confirmed",
      amountMinor: 12_347,
      feeWaived: false,
      ...over,
    });

  equal("the free window is 24 hours", FREE_WINDOW_HOURS, 24);
  /* The policy splits a forfeit through money.ts rather than repeating the
     percentage, so this pins the one definition both of them use. */
  equal("the platform commission is the locked 20 per cent", COMMISSION_PERCENT, 20);
  equal("hoursUntil is fractional", hoursUntil(now, hoursOut(1.5)), 1.5);
  equal("and negative once the lesson has started", hoursUntil(now, hoursOut(-2)), -2);

  const notConfirmed = evaluate({ status: "cancelled" });
  equal("an unconfirmed booking cannot be cancelled", notConfirmed.allowed, false);
  equal("with the right reason", notConfirmed.reason, "not_cancellable");

  const teacher = evaluate({ actor: "teacher", startsAt: hoursOut(-1) });
  equal("a teacher no-show is allowed after the start", teacher.allowed, true);
  equal("with a full refund", teacher.refundMinor, 12_347);
  equal("and the provider reason", teacher.reason, "provider_cancelled");
  equal("nothing is forfeited", teacher.forfeitMinor, 0);

  const admin = evaluate({ actor: "admin", startsAt: hoursOut(2), status: "confirmed" });
  equal("an admin can always let it through", admin.allowed, true);
  equal("with a full refund", admin.refundMinor, 12_347);

  const started = evaluate({ startsAt: hoursOut(-0.5) });
  equal("a student cannot cancel a lesson that has begun", started.allowed, false);
  equal("with the right reason", started.reason, "already_started");
  equal("and waiving would not change it", started.waivable, false);

  const free = evaluate({ startsAt: hoursOut(24) });
  equal("exactly 24 hours out is still free", free.allowed, true);
  equal("with a full refund", free.refundMinor, 12_347);
  equal("and the free window reason", free.reason, "free_window");
  equal("the free window is reported", free.withinFreeWindow, true);

  const freeMove = evaluate({ startsAt: hoursOut(24), intent: "reschedule" });
  equal("and a reschedule is free too", freeMove.allowed, true);
  equal("with the free window reason", freeMove.reason, "free_window");

  const late = evaluate({ startsAt: hoursOut(23.99) });
  equal("a minute inside the window forfeits", late.allowed, true);
  equal("nothing comes back", late.refundMinor, 0);
  equal("the whole payment is kept", late.forfeitMinor, 12_347);
  equal("the platform keeps 20 per cent of it", late.forfeitCommissionMinor, 2_469);
  equal("and the teacher keeps the rest, by subtraction", late.forfeitTeacherNetMinor, 9_878);
  equal("the teacher can still waive it", late.waivable, true);
  equal("with the late reason", late.reason, "late_forfeit");
  check(
    "gross splits exactly, with no cent left over",
    late.forfeitCommissionMinor + late.forfeitTeacherNetMinor === late.forfeitMinor,
  );
  check("and refund plus forfeit is the whole amount", late.refundMinor + late.forfeitMinor === 12_347);

  const waived = evaluate({ startsAt: hoursOut(23.99), feeWaived: true });
  equal("a waived fee refunds in full", waived.refundMinor, 12_347);
  equal("with the waived reason", waived.reason, "late_waived");
  equal("and nothing is kept", waived.forfeitMinor, 0);

  const lateMove = evaluate({ startsAt: hoursOut(23.99), intent: "reschedule" });
  equal("a late reschedule is refused outright", lateMove.allowed, false);
  equal("rather than silently forfeiting", lateMove.refundMinor, 0);
  equal("with the late reason", lateMove.reason, "late_forfeit");
  equal("and a waiver is still on the table", lateMove.waivable, true);

  const waivedMove = evaluate({ startsAt: hoursOut(23.99), intent: "reschedule", feeWaived: true });
  equal("once waived, a late reschedule goes through", waivedMove.allowed, true);

  const pinned = evaluate({ startsAt: hoursOut(3), freeWindowHours: 2 });
  equal("the free window can be pinned for a test", pinned.reason, "free_window");

  const zero = evaluate({ startsAt: hoursOut(1), amountMinor: 0 });
  equal("a free lesson forfeits nothing", zero.forfeitMinor, 0);
  equal("and refunds nothing", zero.refundMinor, 0);

  /* Design rule: no em dashes anywhere a reader can see. */
  const messages = [
    notConfirmed,
    teacher,
    admin,
    started,
    free,
    freeMove,
    late,
    waived,
    lateMove,
  ].map((outcome) => outcome.message);
  equal("no em dash reaches a reader", messages.filter((message) => message.includes("—")), []);
  check("every outcome says something", messages.every((message) => message.trim().length > 20));
}

/* ────────────────────────────────────────────────────────────────────────────
   9. The booking reference

   server-only, so it is imported dynamically. `npm run check:slots` passes
   --conditions=react-server, which makes that import resolve.
   ──────────────────────────────────────────────────────────────────────────── */

async function bookingReferences(): Promise<void> {
  section("9. The booking reference");

  let mint: () => string;
  let looksLikeOne: (value: string) => boolean;
  try {
    const loaded = await import("../src/lib/booking/reference");
    mint = loaded.bookingReference;
    looksLikeOne = loaded.isBookingReference;
  } catch {
    console.log("  SKIP  reference.ts is server-only. Run this through `npm run check:slots`.");
    return;
  }

  const minted = Array.from({ length: 5000 }, () => mint());
  equal("every reference is unique across five thousand mints", new Set(minted).size, 5000);
  equal(
    "every reference keeps the LL- prefix and the reduced alphabet",
    minted.filter((reference) => !/^LL-[2-9A-HJKMNP-TV-Z]{8}$/.test(reference)),
    [],
  );
  equal(
    "and none of them can be misread over the phone",
    minted.filter((reference) => /[01ILOU]/.test(reference.slice(3))),
    [],
  );
  check("a minted reference passes the shape check", looksLikeOne(minted[0] ?? ""));
  check("a legacy six character reference still passes", looksLikeOne("LL-M3K0P2"));
  check("a wrong prefix does not", !looksLikeOne("XX-ABCDEFGH"));
  check("lower case does not", !looksLikeOne("LL-abcdefgh"));
  check("an empty body does not", !looksLikeOne("LL-"));
  check("and neither does something absurdly long", !looksLikeOne(`LL-${"A".repeat(40)}`));
}

/* ────────────────────────────────────────────────────────────────────────────
   Run
   ──────────────────────────────────────────────────────────────────────────── */

async function main(): Promise<void> {
  console.log("Checking the pure booking core.");

  crossZoneDayBoundary();
  daylightSaving();
  midnightCrossing();
  exceptionPrecedence();
  noticeAndHorizon();
  horizonPadding();
  supportingPieces();
  cancellationPolicy();
  await bookingReferences();

  console.log("");
  if (failures.length === 0) {
    console.log(`All ${passed} checks passed.`);
    return;
  }
  console.log(`${failures.length} of ${passed + failures.length} checks FAILED:`);
  for (const failure of failures) console.log(`  - ${failure}`);
  process.exitCode = 1;
}

/* Wrapped rather than run with a top-level await: the package has no
   "type": "module", so tsx compiles this to CJS where a top-level await is a
   build error. Same shape as scripts/seed-mock.ts. */
void main().catch((error: unknown) => {
  console.error("The check did not finish.");
  console.error(error instanceof Error ? error.stack : error);
  process.exitCode = 1;
});
