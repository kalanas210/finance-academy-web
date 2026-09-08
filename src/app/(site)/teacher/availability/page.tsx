import type { Metadata } from "next";
import { redirect } from "next/navigation";

import {
  AvailabilityEditor,
  type BookingSettings,
  type ExceptionRow,
  type WeeklyRuleRow,
} from "@/components/teachers/availability-editor";
import { exceptionRowsFor, ruleRowsFor } from "@/lib/availability-queries";
import { hhmmFromMinutes, MAX_HORIZON_DAYS } from "@/lib/booking/slots";
import { zonedDayKey } from "@/lib/booking/timezones";
import { requireUser } from "@/lib/session";
import { profileForUser } from "@/lib/teacher-queries";

export const metadata: Metadata = {
  title: "Your availability",
  robots: { index: false, follow: false },
};

const MS_PER_DAY = 86_400_000;

/**
 * A clock string the browser's time input will accept.
 *
 * Availability is stored as minutes from local midnight, so a window running
 * past midnight has an end past 1440 and `hhmmFromMinutes` would spell it
 * "25:00", which a time input renders as empty. Bringing it back inside the day
 * is not lossy: the editor and the action both read a finish earlier than the
 * start as "this runs past midnight", so it round trips to the same minutes.
 */
function clockFor(minute: number): string {
  return hhmmFromMinutes(minute >= 1440 ? minute - 1440 : minute);
}

/**
 * Formatted here rather than in the editor.
 *
 * The editor is a client component and renders on the server first. A date
 * formatted by Intl in two places is one of the few things that can come back
 * differently and tear the hydration, so it crosses the boundary as a finished
 * string. UTC is correct because the value is a plain calendar date with no
 * instant behind it.
 */
function dateLabel(date: string): string {
  return new Date(`${date}T00:00:00Z`).toLocaleDateString("en-NZ", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}

export default async function TeacherAvailabilityPage() {
  /* Repeated from the layout on purpose, the way every page in this portal
     does: a page rendered on its own, or a layout that stops being reached,
     must still refuse. */
  const user = await requireUser("/teacher/availability");
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  /* Today on the TEACHER's calendar, not the server's. An exception date has no
     zone of its own and is whatever the teacher typed on their own clock, so a
     server in another zone must not decide which dates are still ahead of
     them. */
  const today = zonedDayKey(new Date(), profile.timezone);
  const horizonEnd = new Date(Date.parse(`${today}T00:00:00Z`) + MAX_HORIZON_DAYS * MS_PER_DAY)
    .toISOString()
    .slice(0, 10);

  const [ruleRows, exceptionRows] = await Promise.all([
    ruleRowsFor(profile.id),
    exceptionRowsFor(profile.id, today, horizonEnd),
  ]);

  /* Narrowed by hand on the way to the browser, and every value is a plain
     string or number. No Drizzle row and no Date crosses the boundary. */
  const rules: WeeklyRuleRow[] = ruleRows
    .map((row) => ({
      id: row.id,
      weekday: row.weekday,
      start: clockFor(row.startMinute),
      end: clockFor(row.endMinute),
      timezone: row.timezone,
      isActive: row.isActive,
    }))
    /* Monday first, matching the day picker. Sunday is weekday 0 in the
       database and belongs at the end of a teacher's week, not the start. */
    .sort(
      (a, b) =>
        (a.weekday === 0 ? 7 : a.weekday) - (b.weekday === 0 ? 7 : b.weekday) ||
        a.start.localeCompare(b.start),
    );

  const exceptions: ExceptionRow[] = exceptionRows.map((row) => ({
    id: row.id,
    date: row.date,
    dateLabel: dateLabel(row.date),
    kind: row.kind,
    start: row.startMinute === null ? null : clockFor(row.startMinute),
    end: row.endMinute === null ? null : clockFor(row.endMinute),
    note: row.note,
  }));

  const settings: BookingSettings = {
    minNoticeHours: profile.minNoticeHours,
    bookingHorizonDays: profile.bookingHorizonDays,
    slotStepMinutes: profile.slotStepMinutes,
    timezone: profile.timezone,
  };

  return (
    <AvailabilityEditor
      rules={rules}
      exceptions={exceptions}
      settings={settings}
      today={today}
    />
  );
}
