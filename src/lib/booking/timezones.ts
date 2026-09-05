import type { RegionId } from "@/lib/regions";

/**
 * Time zones, and the exact way this codebase reads a wall clock.
 *
 * Two jobs live here, and they belong together because both are about "what
 * does a clock in zone Z say".
 *
 * 1. The list a student picks from. The retired single-tutor wizard offered
 *    five zones, which is fine for one tutor in Auckland and useless for a
 *    marketplace whose students sit in Colombo, Dubai, Sydney and London. The
 *    list below is a curated starting point, not a closed set: any valid IANA
 *    zone the browser reports is accepted, and `timezoneOption` synthesises a
 *    label for a zone that is not on the list rather than refusing it.
 *
 * 2. Reading an instant's wall-clock fields in a zone, exactly.
 *    `toZonedTime` from date-fns-tz returns a Date whose SYSTEM-LOCAL fields
 *    happen to spell the target zone's wall clock. That trick breaks when the
 *    system zone has a daylight saving gap at the same wall time: the local
 *    setters it uses quietly move the value, and a slot at 01:00 renders as
 *    02:00 for a developer whose laptop is in London on the last Sunday in
 *    March. Reading the fields out of Intl.DateTimeFormat instead has no such
 *    failure mode, in any system zone, so `zonedParts` is what the slot engine
 *    uses everywhere it needs to know what a clock says.
 *
 * The other direction, wall clock to instant, stays on `fromZonedTime`: given
 * a plain "yyyy-MM-ddTHH:mm:ss" string it builds the date from UTC components
 * and applies the zone offset, so it never touches a system-local setter and
 * is already exact.
 *
 * Pure. No server-only, no next/*, no database: the slot harness runs it
 * directly and client components may import it.
 */

export type TimezoneGroupId =
  | "oceania"
  | "south_asia"
  | "asia_pacific"
  | "middle_east_africa"
  | "europe"
  | "americas"
  | "utc";

export type TimezoneOption = {
  /** The IANA identifier. This is what gets stamped onto a booking. */
  id: string;
  /** The city a reader recognises, for example "Auckland". */
  city: string;
  /** Country or area, for example "New Zealand". Empty for UTC. */
  country: string;
  group: TimezoneGroupId;
};

/* ────────────────────────────────────────────────────────────────────────────
   The list
   ──────────────────────────────────────────────────────────────────────────── */

export const TIMEZONE_OPTIONS: readonly TimezoneOption[] = [
  /* Home markets first, in the same order the region switcher uses. */
  { id: "Pacific/Auckland", city: "Auckland", country: "New Zealand", group: "oceania" },
  { id: "Pacific/Chatham", city: "Chatham Islands", country: "New Zealand", group: "oceania" },
  { id: "Australia/Sydney", city: "Sydney", country: "Australia", group: "oceania" },
  { id: "Australia/Melbourne", city: "Melbourne", country: "Australia", group: "oceania" },
  { id: "Australia/Brisbane", city: "Brisbane", country: "Australia", group: "oceania" },
  { id: "Australia/Adelaide", city: "Adelaide", country: "Australia", group: "oceania" },
  { id: "Australia/Perth", city: "Perth", country: "Australia", group: "oceania" },
  { id: "Australia/Darwin", city: "Darwin", country: "Australia", group: "oceania" },
  { id: "Australia/Hobart", city: "Hobart", country: "Australia", group: "oceania" },
  { id: "Pacific/Fiji", city: "Suva", country: "Fiji", group: "oceania" },

  { id: "Asia/Colombo", city: "Colombo", country: "Sri Lanka", group: "south_asia" },
  { id: "Asia/Kolkata", city: "Chennai", country: "India", group: "south_asia" },
  { id: "Asia/Karachi", city: "Karachi", country: "Pakistan", group: "south_asia" },
  { id: "Asia/Dhaka", city: "Dhaka", country: "Bangladesh", group: "south_asia" },
  { id: "Asia/Kathmandu", city: "Kathmandu", country: "Nepal", group: "south_asia" },
  { id: "Indian/Maldives", city: "Male", country: "Maldives", group: "south_asia" },

  { id: "Asia/Singapore", city: "Singapore", country: "Singapore", group: "asia_pacific" },
  { id: "Asia/Kuala_Lumpur", city: "Kuala Lumpur", country: "Malaysia", group: "asia_pacific" },
  { id: "Asia/Bangkok", city: "Bangkok", country: "Thailand", group: "asia_pacific" },
  { id: "Asia/Jakarta", city: "Jakarta", country: "Indonesia", group: "asia_pacific" },
  { id: "Asia/Manila", city: "Manila", country: "Philippines", group: "asia_pacific" },
  { id: "Asia/Hong_Kong", city: "Hong Kong", country: "Hong Kong", group: "asia_pacific" },
  { id: "Asia/Shanghai", city: "Shanghai", country: "China", group: "asia_pacific" },
  { id: "Asia/Tokyo", city: "Tokyo", country: "Japan", group: "asia_pacific" },
  { id: "Asia/Seoul", city: "Seoul", country: "South Korea", group: "asia_pacific" },

  { id: "Asia/Dubai", city: "Dubai", country: "United Arab Emirates", group: "middle_east_africa" },
  { id: "Asia/Riyadh", city: "Riyadh", country: "Saudi Arabia", group: "middle_east_africa" },
  { id: "Asia/Qatar", city: "Doha", country: "Qatar", group: "middle_east_africa" },
  { id: "Asia/Muscat", city: "Muscat", country: "Oman", group: "middle_east_africa" },
  { id: "Africa/Nairobi", city: "Nairobi", country: "Kenya", group: "middle_east_africa" },
  { id: "Africa/Cairo", city: "Cairo", country: "Egypt", group: "middle_east_africa" },
  { id: "Africa/Lagos", city: "Lagos", country: "Nigeria", group: "middle_east_africa" },
  {
    id: "Africa/Johannesburg",
    city: "Johannesburg",
    country: "South Africa",
    group: "middle_east_africa",
  },

  { id: "Europe/London", city: "London", country: "United Kingdom", group: "europe" },
  { id: "Europe/Dublin", city: "Dublin", country: "Ireland", group: "europe" },
  { id: "Europe/Lisbon", city: "Lisbon", country: "Portugal", group: "europe" },
  { id: "Europe/Paris", city: "Paris", country: "France", group: "europe" },
  { id: "Europe/Berlin", city: "Berlin", country: "Germany", group: "europe" },
  { id: "Europe/Madrid", city: "Madrid", country: "Spain", group: "europe" },
  { id: "Europe/Rome", city: "Rome", country: "Italy", group: "europe" },
  { id: "Europe/Amsterdam", city: "Amsterdam", country: "Netherlands", group: "europe" },
  { id: "Europe/Athens", city: "Athens", country: "Greece", group: "europe" },
  { id: "Europe/Istanbul", city: "Istanbul", country: "Turkey", group: "europe" },
  { id: "Europe/Moscow", city: "Moscow", country: "Russia", group: "europe" },

  { id: "America/Toronto", city: "Toronto", country: "Canada", group: "americas" },
  { id: "America/New_York", city: "New York", country: "United States", group: "americas" },
  { id: "America/Chicago", city: "Chicago", country: "United States", group: "americas" },
  { id: "America/Denver", city: "Denver", country: "United States", group: "americas" },
  { id: "America/Los_Angeles", city: "Los Angeles", country: "United States", group: "americas" },
  { id: "America/Vancouver", city: "Vancouver", country: "Canada", group: "americas" },
  { id: "America/Mexico_City", city: "Mexico City", country: "Mexico", group: "americas" },
  { id: "America/Sao_Paulo", city: "Sao Paulo", country: "Brazil", group: "americas" },
  {
    id: "America/Argentina/Buenos_Aires",
    city: "Buenos Aires",
    country: "Argentina",
    group: "americas",
  },

  { id: "UTC", city: "Coordinated Universal Time", country: "", group: "utc" },
];

/** Heading text for each group, in the order a picker should render them. */
export const TIMEZONE_GROUP_LABELS: readonly { id: TimezoneGroupId; label: string }[] = [
  { id: "oceania", label: "New Zealand and Australia" },
  { id: "south_asia", label: "Sri Lanka and South Asia" },
  { id: "asia_pacific", label: "Asia Pacific" },
  { id: "middle_east_africa", label: "Middle East and Africa" },
  { id: "europe", label: "Europe" },
  { id: "americas", label: "The Americas" },
  { id: "utc", label: "Anywhere else" },
];

/** The list grouped and ordered, ready to render as optgroups. */
export const TIMEZONE_GROUPS: readonly { id: TimezoneGroupId; label: string; zones: TimezoneOption[] }[] =
  TIMEZONE_GROUP_LABELS.map((group) => ({
    id: group.id,
    label: group.label,
    zones: TIMEZONE_OPTIONS.filter((zone) => zone.group === group.id),
  }));

const BY_ID = new Map(TIMEZONE_OPTIONS.map((zone) => [zone.id, zone]));

/* ────────────────────────────────────────────────────────────────────────────
   Validity and defaults
   ──────────────────────────────────────────────────────────────────────────── */

/*
 * Intl throws a RangeError for a zone it does not know, which is both the test
 * and the reason to cache: the constructor is the expensive part, and the slot
 * engine asks about the same handful of zones thousands of times per request.
 */
const validity = new Map<string, boolean>();

/** True when the string is a zone Intl accepts. Used to 400 a bad ?timezone=. */
export function isValidTimezone(value: string): boolean {
  if (typeof value !== "string") return false;
  const id = value.trim();
  if (!id) return false;
  const cached = validity.get(id);
  if (cached !== undefined) return cached;
  let ok = false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: id });
    ok = true;
  } catch {
    ok = false;
  }
  validity.set(id, ok);
  return ok;
}

/**
 * The student's default zone for a region, when the browser reports nothing
 * usable.
 *
 * `global` gets UTC rather than a guess at a city: a region that means "the
 * rest of the world" has no honest local time, and a wrong guess would stamp a
 * receipt with hours the reader does not recognise.
 */
export function fallbackTimezoneFor(region: RegionId): string {
  switch (region) {
    case "nz":
      return "Pacific/Auckland";
    case "au":
      return "Australia/Sydney";
    case "lk":
      return "Asia/Colombo";
    default:
      return "UTC";
  }
}

/**
 * What the browser reported, if we can use it, else the region's default.
 *
 * The reported zone is never rejected for being off the curated list. A device
 * in Reykjavik reports Atlantic/Reykjavik, which is a perfectly good zone and
 * the only honest thing to stamp on that student's booking.
 */
export function resolveStudentTimezone(
  reported: string | null | undefined,
  region: RegionId,
): string {
  if (reported && isValidTimezone(reported)) return reported.trim();
  return fallbackTimezoneFor(region);
}

/* ────────────────────────────────────────────────────────────────────────────
   Labels
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * The option for any valid zone. Synthesised from the identifier when the zone
 * is not on the curated list, so a picker can always show the student's own
 * zone as a selected row instead of silently swapping it for a listed one.
 */
export function timezoneOption(id: string): TimezoneOption | null {
  if (!isValidTimezone(id)) return null;
  const trimmed = id.trim();
  const known = BY_ID.get(trimmed);
  if (known) return known;
  const last = trimmed.split("/").pop() ?? trimmed;
  return {
    id: trimmed,
    city: last.replace(/_/g, " "),
    country: "",
    group: "utc",
  };
}

/** "Auckland, New Zealand". Falls back to the raw identifier. */
export function timezoneLabel(id: string): string {
  const option = timezoneOption(id);
  if (!option) return id;
  return option.country ? `${option.city}, ${option.country}` : option.city;
}

/* ────────────────────────────────────────────────────────────────────────────
   Reading a wall clock, exactly
   ──────────────────────────────────────────────────────────────────────────── */

export type ZonedParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(zone: string): Intl.DateTimeFormat {
  const cached = formatters.get(zone);
  if (cached) return cached;
  /*
   * hourCycle "h23" rather than hour12:false. With hour12 alone, some
   * locale/runtime combinations render midnight as hour 24, which then reads
   * as the wrong day when it is fed back into Date.UTC.
   */
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: zone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  formatters.set(zone, formatter);
  return formatter;
}

/**
 * What a clock in `zone` says at `instant`.
 *
 * Throws a RangeError for an unknown zone, the same way Intl does. Callers in
 * the slot engine validate zones once, up front, rather than per call.
 */
export function zonedParts(instant: Date, zone: string): ZonedParts {
  const parts = formatterFor(zone).formatToParts(instant);
  const out: ZonedParts = { year: 0, month: 1, day: 1, hour: 0, minute: 0, second: 0 };
  for (const part of parts) {
    switch (part.type) {
      case "year":
        out.year = Number(part.value);
        break;
      case "month":
        out.month = Number(part.value);
        break;
      case "day":
        out.day = Number(part.value);
        break;
      case "hour":
        out.hour = Number(part.value);
        break;
      case "minute":
        out.minute = Number(part.value);
        break;
      case "second":
        out.second = Number(part.value);
        break;
      default:
        break;
    }
  }
  return out;
}

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/** "yyyy-MM-dd" for the calendar day `instant` falls on in `zone`. */
export function zonedDayKey(instant: Date, zone: string): string {
  const parts = zonedParts(instant, zone);
  return `${String(parts.year).padStart(4, "0")}-${pad2(parts.month)}-${pad2(parts.day)}`;
}

/**
 * 0 Sunday .. 6 Saturday, for the calendar day `instant` falls on in `zone`.
 *
 * Derived arithmetically from the date rather than from a formatted weekday
 * name, so no locale can change the answer.
 */
export function zonedWeekday(instant: Date, zone: string): number {
  const parts = zonedParts(instant, zone);
  return new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay();
}

/** "5:30 PM" for `instant` in `zone`, matching date-fns' "h:mm a". */
export function zonedTimeLabel(instant: Date, zone: string): string {
  const { hour, minute } = zonedParts(instant, zone);
  const suffix = hour < 12 ? "AM" : "PM";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${pad2(minute)} ${suffix}`;
}

/**
 * "5:30 PM", in `timezone`, falling back to UTC for an unknown zone.
 *
 * Relocated from `src/components/bookings/booking-list.tsx` (S12): the chat
 * surfaces (`message-bubble.tsx`, `thread.tsx`) render a lesson's time in the
 * zone the booking or order session carries, and that need outlives the
 * booking pages themselves.
 */
export function bookingTimeLabel(instant: Date, timezone: string): string {
  const zone = isValidTimezone(timezone) ? timezone : "UTC";
  return zonedTimeLabel(instant, zone);
}

/** "Times shown in Auckland, New Zealand." Relocated alongside `bookingTimeLabel`. */
export function timezoneNote(timezone: string): string {
  return `Times shown in ${timezoneLabel(timezone)}.`;
}

/** Minutes east of UTC at `at`. Positive for Auckland, negative for New York. */
export function utcOffsetMinutes(zone: string, at: Date = new Date()): number {
  const parts = zonedParts(at, zone);
  const asUtc = Date.UTC(
    parts.year,
    parts.month - 1,
    parts.day,
    parts.hour,
    parts.minute,
    parts.second,
  );
  /* Whole minutes: no IANA zone has a sub-minute offset in the modern era. */
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/** "UTC+13:00", "UTC+05:30", or plain "UTC" at zero. For a picker caption. */
export function formatUtcOffset(zone: string, at: Date = new Date()): string {
  if (!isValidTimezone(zone)) return "";
  const minutes = utcOffsetMinutes(zone, at);
  if (minutes === 0) return "UTC";
  const sign = minutes < 0 ? "-" : "+";
  const abs = Math.abs(minutes);
  return `UTC${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}
