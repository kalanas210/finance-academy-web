/**
 * The admin scheduler's slot grid, built from `teacherCalendarWindow`
 * (`src/lib/admin-scheduling-queries.ts`) run through the same
 * `generateTeacherSlots` engine (`src/lib/booking/slots.ts`) the public
 * one-to-one booking grid always has, so "when is this teacher free" answers
 * the identical question here that it does everywhere else on the site -
 * `teacherCalendarWindow` supplies the busy intervals from `order_sessions`
 * directly rather than through `busyIntervals`/`booking/holds.ts`, but the
 * engine itself is untouched and unaware of the difference.
 *
 * Pure presentation: no state, no fetch, no "use client". Every candidate
 * start is already a real, engine-approved slot by the time it reaches here;
 * this only lays them out as a radio group the enclosing form (a client
 * component, for its own `useActionState`) submits directly. The server
 * action re-validates the chosen start against the same engine before
 * writing anything, so nothing here needs to be trusted.
 */

export type CalendarSlot = { startISO: string; label: string };
export type CalendarDay = { dateKey: string; dateLabel: string; slots: CalendarSlot[] };

export function TeacherAvailabilityCalendar({
  days,
  name,
  disabled,
}: {
  days: CalendarDay[];
  /** Radio group name the enclosing form reads as `startsAt`. */
  name: string;
  disabled?: boolean;
}) {
  const hasAnySlot = days.some((day) => day.slots.length > 0);

  if (!hasAnySlot) {
    return (
      <p className="rounded-xl border border-dashed border-line-strong bg-canvas-2 px-4 py-6 text-center text-[0.85rem] text-ink-500">
        No free time in this window for the chosen duration. Try fewer hours, or a different teacher.
      </p>
    );
  }

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {days
        .filter((day) => day.slots.length > 0)
        .map((day) => (
          <div key={day.dateKey} className="rounded-xl border border-line bg-canvas p-3.5">
            <p className="text-[0.8rem] font-semibold text-ink-900">{day.dateLabel}</p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {day.slots.map((slot) => (
                <label
                  key={slot.startISO}
                  className="cursor-pointer rounded-[6px] border border-line-strong bg-white px-2.5 py-1.5 text-[0.8rem] font-semibold text-ink-700 transition-colors has-[:checked]:border-accent-400 has-[:checked]:bg-accent-400 has-[:checked]:text-pine-950 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50"
                >
                  <input
                    type="radio"
                    name={name}
                    value={slot.startISO}
                    disabled={disabled}
                    required
                    className="sr-only"
                  />
                  {slot.label}
                </label>
              ))}
            </div>
          </div>
        ))}
    </div>
  );
}
