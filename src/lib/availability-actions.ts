"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, gte, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import {
  isValidTimezone,
  MAX_HORIZON_DAYS,
  MAX_RULE_END_MINUTE,
  minutesFromHHMM,
} from "@/lib/booking/slots";
import { zonedDayKey } from "@/lib/booking/timezones";
import { requireDb } from "@/lib/db";
import { availabilityExceptions, availabilityRules, teacherProfiles } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/session";
import { isUuid, profileForUser } from "@/lib/teacher-queries";
/* Type-only import: erased at compile time, so it adds no action surface. */
import type { ActionState } from "@/lib/teacher-actions";

/**
 * The teacher availability editor's writes.
 *
 * These are the first actions in the codebase whose output decides when someone
 * else can spend money, so the two house rules matter more here than anywhere.
 * Ownership is re-derived from the session on every call and never read from a
 * form field: a hidden input naming a profile is a suggestion from the browser
 * and nothing more, and honouring one would let a teacher edit when a colleague
 * can be booked. And every write is scoped by `teacherProfileId` in its WHERE
 * clause, so an id belonging to somebody else matches nothing rather than
 * changing their calendar.
 *
 * The module is separate from teacher-actions.ts on purpose. That file is
 * already `"use server"` and every export in a `"use server"` module becomes a
 * network-callable endpoint, so keeping availability here means the admin
 * decisions living there do not grow a wider surface alongside it.
 *
 * Every audit row this file writes names the teacher, `actor: { kind: "user" }`,
 * and that is the only kind it can honestly write. S13 moved administrators out
 * of `user` into `admin_users`, so `audit_log.actor_id` now carries ids from two
 * tables and `actor_kind` is the only thing that says which. `ownProfile()`
 * resolves its user from the public session and refuses anyone without an
 * approved teacher profile of their own, so the id below is always a `user` row.
 * Filing it as `kind: "admin"` would point a reviewer at `admin_users`, where it
 * resolves to nobody, and would turn "a teacher changed their own hours" into
 * "the platform changed a teacher's hours" - which is a different claim about a
 * calendar that decides when a child can be booked.
 */

/** A teacher with sixty separate windows in one week is a broken form, not a schedule. */
const MAX_RULE_ROWS = 60;

/** Nothing else bounds this table, and an editor loop could otherwise fill it. */
const MAX_FUTURE_EXCEPTIONS = 500;

/** What the policy form is allowed to offer. Anything else is refused, not rounded. */
const STEP_CHOICES = [5, 10, 15, 20, 30, 60];

const RETURN_TO = "/teacher/availability";
const LOGIN_REDIRECT = `/login?next=${encodeURIComponent(RETURN_TO)}`;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/* ────────────────────────────────────────────────────────────────────────────
   Form reading

   Copies of the private helpers in teacher-actions.ts rather than imports:
   that module is `"use server"`, so exporting them would publish two form
   parsers as endpoints. They are four lines each.
   ──────────────────────────────────────────────────────────────────────────── */

function field(form: FormData, name: string, max = 500) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * Every value submitted under one repeated name, in document order.
 *
 * The hard ceiling is well above MAX_RULE_ROWS on purpose: truncating at the
 * limit would let an oversized submission through with rows silently missing,
 * and the caller would have nothing left to refuse. It exists only so a crafted
 * request cannot make this loop unbounded.
 */
const MAX_REPEATED_VALUES = 500;

function repeated(form: FormData, name: string) {
  return form
    .getAll(name)
    .filter((value): value is string => typeof value === "string")
    .map((value) => value.trim())
    .slice(0, MAX_REPEATED_VALUES);
}

/**
 * The signed-in teacher's own profile, or a redirect.
 *
 * Sent to the login page with this page as the return path rather than to the
 * application page, matching the gig actions: a teacher whose session lapsed
 * mid-edit should come back to the editor they were in.
 */
async function ownProfile() {
  const user = await getCurrentUser();
  if (!user) redirect(LOGIN_REDIRECT);

  const profile = await profileForUser(user.id);
  return { user, profile };
}

/* ────────────────────────────────────────────────────────────────────────────
   Weekly hours
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Replaces the whole weekly grid in one transaction.
 *
 * Delete every rule for this profile, insert the submitted set. Simpler than
 * diffing, and nothing has a foreign key onto availability_rules, so no row
 * anywhere depends on a particular rule's id surviving.
 *
 * The FormData encoding is three repeated names zipped by index, which is the
 * only shape this codebase's existing helpers support:
 *   rule_weekday : "0".."6"
 *   rule_start   : "HH:mm"
 *   rule_end     : "HH:mm", or "24:00" for midnight
 * Field errors come back keyed by ROW INDEX even though the input names repeat,
 * so the editor can put "that finish is before the start" next to the row it
 * belongs to instead of at the top of a form with nine identical boxes.
 *
 * Each written rule takes the profile's CURRENT timezone. That is the honest
 * reading: the teacher is looking at these hours on today's clock as they save
 * them, so today's clock is the zone they mean.
 */
export async function saveAvailabilityAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const { user, profile } = await ownProfile();
  if (!profile || profile.status !== "approved") {
    return { error: "Only approved teachers can set their teaching hours." };
  }

  const db = requireDb();

  const weekdays = repeated(form, "rule_weekday");
  const starts = repeated(form, "rule_start");
  const ends = repeated(form, "rule_end");

  /* The three arrays are one row each, so a length mismatch means the form was
     not the one we shipped. Saving a zipped-by-index set from mismatched arrays
     would silently pair one row's start with another row's finish. */
  if (weekdays.length !== starts.length || weekdays.length !== ends.length) {
    return { error: "That form did not arrive in one piece. Please reload the page and try again." };
  }
  if (weekdays.length > MAX_RULE_ROWS) {
    return { error: `Please keep this to ${MAX_RULE_ROWS} time windows or fewer.` };
  }

  const fieldErrors: Record<string, string> = {};
  const rows: { weekday: number; startMinute: number; endMinute: number }[] = [];

  for (let index = 0; index < weekdays.length; index += 1) {
    const weekday = Number(weekdays[index]);
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) {
      fieldErrors[`rule_${index}_weekday`] = "Please choose a day.";
      continue;
    }

    const startMinute = minutesFromHHMM(starts[index] ?? "");
    const rawEnd = minutesFromHHMM(ends[index] ?? "");

    if (startMinute === null || startMinute >= 1440) {
      fieldErrors[`rule_${index}_start`] = "Please give a start time.";
      continue;
    }
    if (rawEnd === null) {
      fieldErrors[`rule_${index}_end`] = "Please give a finish time.";
      continue;
    }

    if (rawEnd === startMinute) {
      fieldErrors[`rule_${index}_end`] = "A window needs a finish different from its start.";
      continue;
    }

    /*
     * Availability is stored as minutes from local midnight, so a window that
     * runs past midnight is simply an end past 1440. A finish that reads
     * earlier than the start is therefore not an error: it is the teacher
     * saying "until 1am". Midnight itself arrives from a browser time input as
     * "00:00" and lands here the same way. The equality case is refused above
     * rather than folded in here, so that a genuine 00:00 to 24:00 day stays a
     * whole day instead of being read as a zero-length window.
     */
    const endMinute = rawEnd < startMinute ? rawEnd + 1440 : rawEnd;

    if (endMinute > MAX_RULE_END_MINUTE) {
      fieldErrors[`rule_${index}_end`] = "A single window cannot run longer than a day.";
      continue;
    }

    rows.push({ weekday, startMinute, endMinute });
  }

  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  await db.transaction(async (tx) => {
    await tx
      .delete(availabilityRules)
      .where(eq(availabilityRules.teacherProfileId, profile.id));

    if (rows.length > 0) {
      await tx.insert(availabilityRules).values(
        rows.map((row) => ({
          teacherProfileId: profile.id,
          weekday: row.weekday,
          startMinute: row.startMinute,
          endMinute: row.endMinute,
          timezone: profile.timezone,
          isActive: true,
        })),
      );
    }
  });

  await audit({
    actor: { kind: "user", id: user.id },
    action: "availability.updated",
    entityType: "teacher_profile",
    entityId: profile.id,
    detail: { windows: rows.length, timezone: profile.timezone },
  });

  revalidatePath(RETURN_TO);
  revalidatePath("/teacher");

  if (rows.length === 0) {
    return { ok: "Saved. Your week is empty, so nobody can book a time with you yet." };
  }
  return { ok: "Saved. Students see these hours in their own time zone." };
}

/* ────────────────────────────────────────────────────────────────────────────
   How far ahead, and in which zone
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * The three calendar settings, plus the zone they are all read in.
 *
 * The timezone lives on the same form as the notice and horizon because this
 * is the page where it decides something: it is what a blocked day and a set of
 * one-off hours are read against, and a teacher changing it anywhere else has
 * no way of knowing that.
 */
export async function saveBookingPolicyAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const { user, profile } = await ownProfile();
  if (!profile || profile.status !== "approved") {
    return { error: "Only approved teachers can change their booking settings." };
  }

  const db = requireDb();

  const notice = Number(field(form, "min_notice_hours", 5));
  const horizon = Number(field(form, "booking_horizon_days", 5));
  const step = Number(field(form, "slot_step_minutes", 5));
  const timezone = field(form, "timezone", 60);

  const fieldErrors: Record<string, string> = {};

  if (!Number.isInteger(notice) || notice < 0 || notice > 168) {
    fieldErrors.min_notice_hours = "Please choose between no notice and a week.";
  }
  if (!Number.isInteger(horizon) || horizon < 1 || horizon > MAX_HORIZON_DAYS) {
    fieldErrors.booking_horizon_days = `Please choose between 1 and ${MAX_HORIZON_DAYS} days.`;
  }
  if (!STEP_CHOICES.includes(step)) {
    fieldErrors.slot_step_minutes = "Please choose one of the offered gaps.";
  }
  /* Refused rather than ignored. A zone we cannot read would leave every
     exception on this profile being interpreted against a fallback, which moves
     a teacher's blocked days without telling them. */
  if (!isValidTimezone(timezone)) {
    fieldErrors.timezone = "Please choose a time zone from the list.";
  }

  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  await db
    .update(teacherProfiles)
    .set({
      minNoticeHours: notice,
      bookingHorizonDays: horizon,
      slotStepMinutes: step,
      timezone,
    })
    .where(eq(teacherProfiles.id, profile.id));

  await audit({
    actor: { kind: "user", id: user.id },
    action: "availability.policy_updated",
    entityType: "teacher_profile",
    entityId: profile.id,
    detail: {
      minNoticeHours: notice,
      bookingHorizonDays: horizon,
      slotStepMinutes: step,
      timezone,
      previousTimezone: profile.timezone,
    },
  });

  revalidatePath(RETURN_TO);
  revalidatePath("/teacher");
  revalidatePath("/teacher/profile");
  return { ok: "Saved." };
}

/* ────────────────────────────────────────────────────────────────────────────
   Days off and one-off changes
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * One date exception.
 *
 * A `block` with no window closes the whole day and beats everything, including
 * an override the teacher forgot to remove: somebody who blocks a day expects
 * the day off. A `block` with a window takes that part of the day out of
 * whatever else applies. An `override` replaces the day's weekly hours outright
 * and therefore has to carry a window, which is why one without is refused
 * rather than saved as a row that quietly does nothing.
 */
export async function addAvailabilityExceptionAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const { user, profile } = await ownProfile();
  if (!profile || profile.status !== "approved") {
    return { error: "Only approved teachers can change their calendar." };
  }

  const db = requireDb();

  const date = field(form, "exception_date", 10);
  const kind = field(form, "exception_kind", 10) === "override" ? "override" : "block";
  const rawStart = field(form, "exception_start", 5);
  const rawEnd = field(form, "exception_end", 5);
  const note = field(form, "exception_note", 300);

  const fieldErrors: Record<string, string> = {};

  /* Today on the TEACHER's calendar, not the server's. An exception date has no
     zone of its own and is whatever the teacher typed on their own clock, so a
     server sitting in another zone must not decide which dates are behind
     them. */
  const today = zonedDayKey(new Date(), profile.timezone);

  /* Both the shape and the reality: "2026-02-30" matches the pattern and is
     not a date, and Postgres would reject it from inside the insert. */
  const parsed = DATE_PATTERN.test(date) ? new Date(`${date}T12:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== date) {
    fieldErrors.exception_date = "Please pick a date.";
  } else if (date < today) {
    /* Compared as strings, which is exact for yyyy-MM-dd and needs no timezone
       reasoning beyond the day key above. */
    fieldErrors.exception_date = "That date has already passed. Please pick one still to come.";
  }

  const hasStart = rawStart.length > 0;
  const hasEnd = rawEnd.length > 0;
  let startMinute: number | null = null;
  let endMinute: number | null = null;

  if (hasStart || hasEnd) {
    const start = minutesFromHHMM(rawStart);
    const end = minutesFromHHMM(rawEnd);

    if (start === null || start >= 1440) {
      fieldErrors.exception_start = "Please give a start time, or leave both times empty.";
    } else if (end === null) {
      fieldErrors.exception_end = "Please give a finish time, or leave both times empty.";
    } else if (end === start) {
      fieldErrors.exception_end = "A window needs a finish different from its start.";
    } else {
      /* Same convention as the weekly hours: a finish that reads earlier than
         the start means the window runs past midnight. */
      const closed = end < start ? end + 1440 : end;
      if (closed > MAX_RULE_END_MINUTE) {
        fieldErrors.exception_end = "A single window cannot run longer than a day.";
      } else {
        startMinute = start;
        endMinute = closed;
      }
    }
  } else if (kind === "override") {
    fieldErrors.exception_start =
      "Different hours need a start and a finish. To take the day off, choose to block it instead.";
  }

  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  /* The only bound on this table. Old dates are left alone rather than being
     swept up here: they are the record of a calendar somebody was booked
     against, and deleting them is not this button's job. */
  const [existing] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(availabilityExceptions)
    .where(
      and(
        eq(availabilityExceptions.teacherProfileId, profile.id),
        gte(availabilityExceptions.date, today),
      ),
    );

  if ((existing?.n ?? 0) >= MAX_FUTURE_EXCEPTIONS) {
    return {
      error: "You already have as many one-off changes as we hold. Please remove some first.",
    };
  }

  await db.insert(availabilityExceptions).values({
    teacherProfileId: profile.id,
    date,
    kind,
    startMinute,
    endMinute,
    note: note || null,
  });

  await audit({
    actor: { kind: "user", id: user.id },
    action: "availability.updated",
    entityType: "teacher_profile",
    entityId: profile.id,
    detail: { exception: { date, kind, startMinute, endMinute } },
  });

  revalidatePath(RETURN_TO);
  revalidatePath("/teacher");

  if (kind === "override") return { ok: `Saved. ${date} now uses those hours instead.` };
  return {
    ok: startMinute === null ? `Saved. ${date} is now off.` : `Saved. That part of ${date} is now blocked.`,
  };
}

/**
 * Removes one exception.
 *
 * The void FormData shape: no ActionState, silent returns, and the delete
 * scoped to this profile so an id from another teacher's calendar matches
 * nothing rather than reopening their day off.
 */
export async function deleteAvailabilityExceptionAction(form: FormData): Promise<void> {
  const { user, profile } = await ownProfile();
  if (!profile || profile.status !== "approved") return;

  /* Checked before it reaches Postgres: a non-uuid compared against a uuid
     column is a cast error, not a miss, and this action has no way to report
     one. */
  const id = field(form, "exceptionId", 40);
  if (!isUuid(id)) return;

  const db = requireDb();
  const deleted = await db
    .delete(availabilityExceptions)
    .where(
      and(
        eq(availabilityExceptions.id, id),
        eq(availabilityExceptions.teacherProfileId, profile.id),
      ),
    )
    .returning({ id: availabilityExceptions.id });

  if (deleted.length === 0) return;

  await audit({
    actor: { kind: "user", id: user.id },
    action: "availability.updated",
    entityType: "teacher_profile",
    entityId: profile.id,
    detail: { removedException: id },
  });

  revalidatePath(RETURN_TO);
  revalidatePath("/teacher");
}
