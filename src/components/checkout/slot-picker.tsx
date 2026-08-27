"use client";

import { useMemo } from "react";
import { BookingCalendar } from "@/components/booking/calendar";
import { Field, Select } from "@/components/booking/fields";
import { Empty, Notice } from "@/components/ui/panel";
import { groupByPeriod, type Slot } from "@/lib/booking/slots";
import { TIMEZONE_GROUPS, timezoneOption } from "@/lib/booking/timezones";
import { cn } from "@/lib/utils";
import { formatDayLabel, formatZoneCaption } from "./order-summary";

/**
 * Picking a time.
 *
 * Two controls and one rule: every time on this screen is the student's own
 * clock. The zone starts as whatever the browser reports and the student can
 * change it, and when they do the whole grid is re-fetched rather than
 * re-labelled in the browser, because a different zone can move a slot onto a
 * different calendar day and only the server's engine knows which one.
 *
 * The month grid is `BookingCalendar`, reused exactly as it is. It takes a
 * COUNT per day, not a list, which is what `slotCounts` on the server produces
 * and what the availability endpoint sends as `counts`.
 */

export type SlotPickerProps = {
  /** yyyy-MM-dd in the student's zone -> that day's slots. */
  days: Record<string, Slot[]>;
  /** yyyy-MM-dd -> how many slots, for the month grid. */
  counts: Record<string, number>;
  loading: boolean;
  /** A reader-facing sentence, or null. */
  error: string | null;
  timezone: string;
  onTimezoneChange: (timezone: string) => void;
  selectedDay: string | null;
  onSelectDay: (dayKey: string) => void;
  selectedStart: string | null;
  onSelectStart: (startISO: string) => void;
  teacherName: string;
};

export function SlotPicker({
  days,
  counts,
  loading,
  error,
  timezone,
  onTimezoneChange,
  selectedDay,
  onSelectDay,
  selectedStart,
  onSelectStart,
  teacherName,
}: SlotPickerProps) {
  /*
   * The reader's own zone may not be on the curated list. Offering it as its
   * own option keeps the select showing what their booking will actually be
   * stamped with, instead of silently snapping them to a listed neighbour.
   */
  const extraZone = useMemo(() => {
    const listed = TIMEZONE_GROUPS.some((group) =>
      group.zones.some((zone) => zone.id === timezone),
    );
    return listed ? null : timezoneOption(timezone);
  }, [timezone]);

  const daySlots = selectedDay ? (days[selectedDay] ?? []) : [];
  const periods = groupByPeriod(daySlots);
  const hasAnySlots = Object.keys(counts).length > 0;

  return (
    <div>
      <Field
        label="Your time zone"
        htmlFor="checkout-timezone"
        hint={`Times below are shown in ${formatZoneCaption(timezone)}. ${teacherName} sees the same lesson in their own zone.`}
        className="max-w-md"
      >
        <Select
          id="checkout-timezone"
          value={timezone}
          onChange={(event) => onTimezoneChange(event.target.value)}
        >
          {extraZone ? (
            <option value={extraZone.id}>
              {extraZone.country ? `${extraZone.city}, ${extraZone.country}` : extraZone.city}
            </option>
          ) : null}
          {TIMEZONE_GROUPS.map((group) => (
            <optgroup key={group.id} label={group.label}>
              {group.zones.map((zone) => (
                <option key={zone.id} value={zone.id}>
                  {zone.country ? `${zone.city}, ${zone.country}` : zone.city}
                </option>
              ))}
            </optgroup>
          ))}
        </Select>
      </Field>

      {error ? (
        <div className="mt-6">
          <Notice tone="warn" title="We could not load the calendar">
            {error}
          </Notice>
        </div>
      ) : null}

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)] lg:gap-8">
        <BookingCalendar
          availability={counts}
          value={selectedDay}
          onChange={onSelectDay}
          loading={loading}
        />

        <div className="min-w-0">
          {selectedDay ? (
            /* The key is ALREADY a calendar day in the student's zone, so it
               is spelled out at midday UTC rather than converted again.
               Anchoring at midnight instead would let a zone whose day starts
               at 00:00 UTC-something render the day before. */
            <p className="text-[0.95rem] font-semibold text-ink-900">
              {formatDayLabel(`${selectedDay}T12:00:00Z`, "UTC")}
            </p>
          ) : (
            <p className="text-[0.95rem] font-semibold text-ink-900">Pick a day</p>
          )}

          {periods.length ? (
            <div className="mt-4 grid gap-5">
              {periods.map((group) => (
                <div key={group.period}>
                  {/* Normal-case and quiet. A tracked-out capital label is the
                      one kicker pattern this design system refuses. */}
                  <p className="text-[0.8rem] font-semibold text-ink-400">{group.period}</p>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
                    {group.slots.map((slot) => {
                      const selected = selectedStart === slot.start;
                      return (
                        <button
                          key={slot.start}
                          type="button"
                          onClick={() => onSelectStart(slot.start)}
                          aria-pressed={selected}
                          className={cn(
                            "h-11 rounded-xl border text-[0.875rem] font-medium transition-colors duration-200",
                            selected
                              ? "border-pine-800 bg-pine-800 text-white"
                              : "border-line bg-white text-ink-800 hover:border-brand-400 hover:text-brand-700",
                          )}
                        >
                          {slot.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="mt-4">
              <Empty>
                {loading
                  ? "Checking the calendar."
                  : selectedDay
                    ? "No times left on that day. Try another one."
                    : hasAnySlots
                      ? "Choose a highlighted day to see the times on it."
                      : `${teacherName} has no open times over the next few weeks. Try again soon, or look at another teacher.`}
              </Empty>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
