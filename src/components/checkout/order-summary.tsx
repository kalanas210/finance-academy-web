import type { ReactNode } from "react";
import { CalendarDays, Clock3, GraduationCap } from "lucide-react";
import { Panel, Row, Rows } from "@/components/ui/panel";
import { formatUtcOffset, timezoneLabel, zonedTimeLabel } from "@/lib/booking/timezones";

/**
 * What the reader is buying, shown beside every step of checkout and again on
 * the receipt.
 *
 * Deliberately NOT a client module. It renders no state of its own, and the
 * confirmed page is a server component that needs the same three date
 * formatters the client flow uses. Marking this "use client" would turn those
 * exports into client references the server could not call, and the formatters
 * would end up written twice, in two files, drifting.
 *
 * Every instant handed in is an ISO UTC string and every label is rendered in
 * the STUDENT's zone. That is the only clock this surface ever shows: a
 * student in Colombo booking a teacher in Auckland must never have to work out
 * which one a time on the page belongs to.
 */

/* ────────────────────────────────────────────────────────────────────────────
   Dates, in the student's zone
   ──────────────────────────────────────────────────────────────────────────── */

const dayFormatters = new Map<string, Intl.DateTimeFormat>();

function dayFormatterFor(timezone: string): Intl.DateTimeFormat {
  const cached = dayFormatters.get(timezone);
  if (cached) return cached;
  const formatter = new Intl.DateTimeFormat("en-NZ", {
    timeZone: timezone,
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  dayFormatters.set(timezone, formatter);
  return formatter;
}

/** "Tuesday 15 September 2026", in `timezone`. Empty for an unusable input. */
export function formatDayLabel(iso: string, timezone: string): string {
  if (!iso) return "";
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  try {
    return dayFormatterFor(timezone).format(at);
  } catch {
    /* An unknown zone throws in the Intl constructor. A booking that already
       exists is worth showing with a slightly wrong clock rather than not at
       all, so fall back to UTC and say so through the caption elsewhere. */
    return dayFormatterFor("UTC").format(at);
  }
}

/** "5:30 PM to 6:30 PM", in `timezone`. Empty for an unusable input. */
export function formatTimeRange(startISO: string, endISO: string, timezone: string): string {
  if (!startISO || !endISO) return "";
  const start = new Date(startISO);
  const end = new Date(endISO);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return "";
  try {
    return `${zonedTimeLabel(start, timezone)} to ${zonedTimeLabel(end, timezone)}`;
  } catch {
    return `${zonedTimeLabel(start, "UTC")} to ${zonedTimeLabel(end, "UTC")}`;
  }
}

/** "Colombo, Sri Lanka, UTC+05:30". The caption under every time on the page. */
export function formatZoneCaption(timezone: string): string {
  const offset = formatUtcOffset(timezone);
  const label = timezoneLabel(timezone);
  return offset ? `${label}, ${offset}` : label;
}

/* ────────────────────────────────────────────────────────────────────────────
   The panel
   ──────────────────────────────────────────────────────────────────────────── */

export type OrderSummaryProps = {
  title?: string;
  teacherName: string;
  gigTitle: string;
  subject: string;
  durationMinutes: number;
  /** Already formatted for the reader's region, for example "LKR 4,500". */
  priceLabel: string;
  /** The student's IANA zone. Every time below is rendered in it. */
  timezone: string;
  startISO?: string | null;
  endISO?: string | null;
  /** A countdown, a caution, or the reference. Sits under the hairline. */
  footer?: ReactNode;
};

export function OrderSummary({
  title = "Your lesson",
  teacherName,
  gigTitle,
  subject,
  durationMinutes,
  priceLabel,
  timezone,
  startISO,
  endISO,
  footer,
}: OrderSummaryProps) {
  const day = startISO ? formatDayLabel(startISO, timezone) : "";
  const time = startISO && endISO ? formatTimeRange(startISO, endISO, timezone) : "";

  return (
    <Panel title={title}>
      <div className="flex gap-3">
        <GraduationCap className="mt-0.5 size-4 shrink-0 text-brand-600" />
        <div className="min-w-0">
          <p className="text-[0.95rem] font-semibold text-ink-900">{gigTitle}</p>
          <p className="mt-1 text-[0.85rem] text-ink-500">
            {subject} with {teacherName}
          </p>
        </div>
      </div>

      <div className="mt-5 border-t border-line pt-1">
        <Rows>
          <Row
            label="When"
            value={
              day ? (
                <span className="block text-right">
                  <span className="flex items-center justify-end gap-1.5">
                    <CalendarDays className="size-3.5 text-ink-400" />
                    {day}
                  </span>
                  <span className="mt-0.5 block text-[0.85rem] text-ink-500">{time}</span>
                  <span className="mt-0.5 block text-[0.78rem] text-ink-400">
                    {formatZoneCaption(timezone)}
                  </span>
                </span>
              ) : (
                <span className="text-ink-400">Not chosen yet</span>
              )
            }
          />
          <Row
            label="Length"
            value={
              <span className="flex items-center gap-1.5">
                <Clock3 className="size-3.5 text-ink-400" />
                {durationMinutes} minutes
              </span>
            }
          />
          <Row label="Total" value={<span className="text-[1.05rem]">{priceLabel}</span>} />
        </Rows>
      </div>

      {footer ? <div className="mt-5 border-t border-line pt-5">{footer}</div> : null}
    </Panel>
  );
}
