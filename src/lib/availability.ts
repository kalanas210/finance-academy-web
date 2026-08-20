import { addMinutes, format } from "date-fns";
import { fromZonedTime, toZonedTime } from "date-fns-tz";

/**
 * Availability is generated from the tutor's own working hours (declared below,
 * in the tutor's home time zone) and then filtered against whatever calendar
 * source is configured. Everything the browser sees is already converted into
 * the student's chosen time zone.
 */

/** The tutor's own time zone, working hours below are expressed in it. */
export const TUTOR_TIMEZONE = "Pacific/Auckland";

/** 0 = Sunday … 6 = Saturday. Times are 24h "HH:mm" in TUTOR_TIMEZONE. */
export const workingHours: Record<number, { start: string; end: string }[]> = {
  0: [], // Sunday, closed
  1: [{ start: "17:00", end: "21:00" }],
  2: [{ start: "17:00", end: "21:00" }],
  3: [{ start: "17:00", end: "21:00" }],
  4: [{ start: "17:00", end: "21:00" }],
  5: [{ start: "17:00", end: "20:00" }],
  6: [
    { start: "09:00", end: "12:00" },
    { start: "14:00", end: "18:00" },
  ],
};

/** Minimum notice before a session can be booked. */
export const MIN_NOTICE_HOURS = 12;
/** How far ahead students may book. */
export const BOOKING_HORIZON_DAYS = 60;
/** Gap between the start of one candidate slot and the next. */
export const SLOT_STEP_MINUTES = 30;

export const timezoneOptions = [
  { id: "Pacific/Auckland", label: "New Zealand", city: "Auckland" },
  { id: "Australia/Sydney", label: "Australia", city: "Sydney" },
  { id: "Asia/Colombo", label: "Sri Lanka", city: "Colombo" },
  { id: "Europe/London", label: "United Kingdom", city: "London" },
  { id: "Asia/Dubai", label: "UAE", city: "Dubai" },
] as const;

export type Slot = {
  /** Slot start as an ISO UTC instant, the value the server books on. */
  start: string;
  /** "5:30 PM", already in the student's time zone. */
  label: string;
  period: "Morning" | "Afternoon" | "Evening";
};

function minutesOf(hhmm: string) {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

/** All candidate starts for one calendar day in TUTOR_TIMEZONE. */
function candidatesForTutorDay(dayKey: string, durationMinutes: number): Date[] {
  const [y, m, d] = dayKey.split("-").map(Number);
  // Midday avoids DST edges when we only need the weekday.
  const weekday = toZonedTime(fromZonedTime(`${dayKey}T12:00:00`, TUTOR_TIMEZONE), TUTOR_TIMEZONE).getDay();
  const windows = workingHours[weekday] ?? [];
  const out: Date[] = [];

  for (const w of windows) {
    const startMin = minutesOf(w.start);
    const endMin = minutesOf(w.end);
    for (let t = startMin; t + durationMinutes <= endMin; t += SLOT_STEP_MINUTES) {
      const hh = String(Math.floor(t / 60)).padStart(2, "0");
      const mm = String(t % 60).padStart(2, "0");
      out.push(
        fromZonedTime(
          `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T${hh}:${mm}:00`,
          TUTOR_TIMEZONE,
        ),
      );
    }
  }
  return out;
}

function tutorDayKeys(from: Date, days: number) {
  const keys: string[] = [];
  for (let i = 0; i < days; i++) {
    const d = new Date(from.getTime() + i * 86_400_000);
    keys.push(format(toZonedTime(d, TUTOR_TIMEZONE), "yyyy-MM-dd"));
  }
  return keys;
}

function periodOf(date: Date, timezone: string): Slot["period"] {
  const hour = Number(format(toZonedTime(date, timezone), "H"));
  if (hour < 12) return "Morning";
  if (hour < 17) return "Afternoon";
  return "Evening";
}

export function toSlot(start: Date, timezone: string): Slot {
  return {
    start: start.toISOString(),
    label: format(toZonedTime(start, timezone), "h:mm a"),
    period: periodOf(start, timezone),
  };
}

/**
 * Every bookable start over the horizon, minus anything already busy.
 * `busy` is a list of [start, end) UTC intervals from the calendar provider.
 */
export function generateSlots({
  durationMinutes,
  timezone,
  busy = [],
  now = new Date(),
  days = BOOKING_HORIZON_DAYS,
}: {
  durationMinutes: number;
  timezone: string;
  busy?: { start: Date; end: Date }[];
  now?: Date;
  days?: number;
}) {
  const earliest = addMinutes(now, MIN_NOTICE_HOURS * 60);
  const slots: Date[] = [];

  // Pad by a day on each side so time-zone shifts near midnight are covered.
  for (const key of tutorDayKeys(addMinutes(now, -24 * 60), days + 2)) {
    for (const start of candidatesForTutorDay(key, durationMinutes)) {
      if (start < earliest) continue;
      const end = addMinutes(start, durationMinutes);
      const clash = busy.some((b) => start < b.end && end > b.start);
      if (!clash) slots.push(start);
    }
  }

  /** Grouped by the calendar day the student sees, in their own time zone. */
  const byDay = new Map<string, Slot[]>();
  for (const start of slots) {
    const key = format(toZonedTime(start, timezone), "yyyy-MM-dd");
    const list = byDay.get(key) ?? [];
    list.push(toSlot(start, timezone));
    byDay.set(key, list);
  }

  return byDay;
}
