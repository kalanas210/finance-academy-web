/**
 * The age gate.
 *
 * Signup collects a date of birth and nothing else decides what an account may
 * do at creation time. The rules are the client's, signed off 27 August 2026:
 *
 *   under 13   refused, politely, with no account created
 *   13 to 15   a parent or guardian must approve an emailed consent link
 *              before the account can book, chat or join a lesson
 *   16 to 17   the student consents for themselves, parent contact still kept
 *   18+        normal
 *
 * Age is always computed, never stored. A stored band would quietly go stale
 * on the account holder's birthday, which is exactly when it matters.
 */

export const MIN_SIGNUP_AGE = 13;
export const PARENTAL_CONSENT_MAX_AGE = 15;
export const ADULT_AGE = 18;

export type AgeBand = "under_13" | "13_15" | "16_17" | "adult";

/**
 * Whole years elapsed, on the calendar rather than by division.
 *
 * Both dates are read in UTC. The date of birth is a civil date with no zone,
 * while "now" is a real instant, so around a birthday the two can disagree by
 * a day for a student east of Greenwich. That skew is left in on purpose,
 * because it only ever errs one way: every market we serve is ahead of UTC
 * (Asia/Colombo +5:30, Australia/Sydney +10, Pacific/Auckland +12), so the UTC
 * date lags the student's local date and the computed age is never HIGHER
 * than the real one. A child turning 13 today may be asked to come back
 * tomorrow, which is a small annoyance; a twelve-year-old is never admitted,
 * which is the outcome that actually matters.
 */
export function ageInYears(dateOfBirth: Date, on: Date = new Date()) {
  let age = on.getUTCFullYear() - dateOfBirth.getUTCFullYear();
  const monthDelta = on.getUTCMonth() - dateOfBirth.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && on.getUTCDate() < dateOfBirth.getUTCDate())) {
    age -= 1;
  }
  return age;
}

export function bandForAge(age: number): AgeBand {
  if (age < MIN_SIGNUP_AGE) return "under_13";
  if (age <= PARENTAL_CONSENT_MAX_AGE) return "13_15";
  if (age < ADULT_AGE) return "16_17";
  return "adult";
}

/**
 * Parses the `YYYY-MM-DD` a date input produces, as UTC midnight.
 *
 * Passing the string to `new Date()` would be read as UTC anyway, but building
 * it explicitly keeps the parse from drifting if the format ever changes, and
 * rejects the impossible dates a bare parse silently rolls over (31 February
 * becoming 3 March).
 */
export function parseDateOfBirth(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date;
}

export type AgeGateResult =
  | { ok: false; reason: "invalid"; message: string }
  | { ok: false; reason: "future"; message: string }
  | { ok: false; reason: "implausible"; message: string }
  | { ok: false; reason: "under_13"; message: string }
  | { ok: false; reason: "parent_email_required"; message: string }
  | {
      ok: true;
      band: Exclude<AgeBand, "under_13">;
      age: number;
      dateOfBirth: string;
      /** Consent the parent must give, or the student gives for themselves. */
      consentKind: "parental" | "self";
      /** True until a parent approves. Browsing works, booking does not. */
      restricted: boolean;
    };

/**
 * Runs the whole gate in one place, so the signup action, and any later flow
 * that needs to re-check, cannot drift apart.
 */
export function evaluateAgeGate({
  dateOfBirth,
  parentEmail,
  now = new Date(),
}: {
  dateOfBirth: string;
  parentEmail?: string | null;
  now?: Date;
}): AgeGateResult {
  const dob = parseDateOfBirth(dateOfBirth);
  if (!dob) {
    return { ok: false, reason: "invalid", message: "Please enter your date of birth." };
  }
  if (dob.getTime() > now.getTime()) {
    return { ok: false, reason: "future", message: "That date of birth is in the future." };
  }

  const age = ageInYears(dob, now);
  if (age > 120) {
    return {
      ok: false,
      reason: "implausible",
      message: "Please check the date of birth and try again.",
    };
  }

  const band = bandForAge(age);

  if (band === "under_13") {
    return {
      ok: false,
      reason: "under_13",
      message:
        "Lemon Learning is for students aged 13 and over, so we are not able to create an account today. If you are learning with us through a parent or school, ask them to get in touch and we will help.",
    };
  }

  /* Parent contact is required for the whole under-18 range. The locked
     decision asks for it at 13-15 to gate the account, and at 16-17 to be
     "still captured", which is not captured at all if it is optional. What
     differs between the two bands is who consents and whether the account is
     restricted, not whether we hold a guardian's address. */
  if (band !== "adult" && !parentEmail?.trim()) {
    return {
      ok: false,
      reason: "parent_email_required",
      message:
        band === "13_15"
          ? "Please add a parent or guardian email so we can send them a consent link."
          : "Please add a parent or guardian email so we have someone to contact.",
    };
  }

  return {
    ok: true,
    band,
    age,
    dateOfBirth: dob.toISOString().slice(0, 10),
    consentKind: band === "13_15" ? "parental" : "self",
    restricted: band === "13_15",
  };
}

/** The three things a parent is agreeing to when they follow the link. */
export const CONSENT_SCOPE = [
  "account",
  "data_collection",
  "lesson_recording",
] as const;
