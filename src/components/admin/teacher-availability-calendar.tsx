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
    /* "a later window" names the third way out, now that there is one. The
       grid is bounded to the window whose occupancy the page actually loaded,
       so an empty fortnight is an ordinary outcome rather than a dead end,
       and an admin told only to try fewer hours or another teacher would
       change the wrong thing. */
    return (
      <p className="rounded-xl border border-dashed border-line-strong bg-canvas-2 px-4 py-6 text-center text-[0.85rem] text-ink-500">
        No free time in this window for the chosen duration. Try fewer hours, a later window, or a
        different teacher.
      </p>
    );
  }

  return (
    /* `@container`, not `sm:`/`lg:`, for the same reason the scheduler's
       filter row above it changed: this grid renders inside the order page's
       aside, a fixed 380px column from lg up, so `sm:grid-cols-2
       lg:grid-cols-3` resolved to THREE columns on every desktop and left
       each day card about 100px wide - narrower than a single "10:00 am"
       chip, which then spilled out of its own card. Asking the container
       instead gives one full-width column of day cards at 380px, where the
       chips flow several to a line and the whole day reads at a glance, and
       the two- and three-column layouts come back unchanged as soon as the
       aside collapses to a full-width column below lg.

       One column is TALLER, not shorter, and an earlier version of this
       comment claimed the opposite. Three cramped columns paid a card's
       border, padding and date line once per row; one column pays it once per
       day, and the shorter default session (one hour, not the whole order)
       multiplies the chips inside each card too, because the engine walks
       candidate starts at a fixed step and keeps every one where
       `minute + duration` still fits the window. The aside grows by roughly
       600px for ordinary availability. That is the price of the chips being
       legible at 380px, it is worth paying, and it is paid for by the two
       things below rather than by going back to 100px cards: the page now
       renders one bounded window instead of a whole horizon, and this grid
       scrolls inside itself.

       The scroll box is what keeps "Schedule this N hour session" reachable.
       That button sits below the entire grid, so without a bound the admin
       picks a time near the top and then scrolls the full length of the
       calendar to commit it - six times over for a six week plan. `pin-tall`
       on the aside does not save it: globals.css gates that to viewports at
       least 1000px tall precisely because a pinned column taller than the
       viewport hides its own last card. The cap is in rem so the list is
       always a list rather than a page, and in vh as well so a short laptop
       still gets the commit button on screen; `overscroll-contain` stops a
       scroll that reaches the end of the calendar from carrying on and
       taking the whole page with it. Verified against this repo's own
       Tailwind 4.3.3 by compiling the class rather than trusting arbitrary
       value syntax from memory: `max-h-[min(26rem,55vh)]` emits
       `max-height: min(26rem, 55vh)`. The rejected alternative was paging the
       DAYS inside this component, which would need either JS in a
       deliberately JS-free grid or a second set of GET controls competing
       with the window paging that already exists in the filter row.

       The `@container` wrapper is not decoration either. `container-type`
       makes an element a container for its DESCENDANTS and never for itself,
       so merging these divs would leave the `@sm:`/`@xl:` variants with no
       container to measure and pin the grid at one column at every width. */
    <div className="@container">
      <div className="max-h-[min(26rem,55vh)] overflow-y-auto overscroll-contain pr-1">
        <div className="grid gap-4 @sm:grid-cols-2 @xl:grid-cols-3">
          {days
            .filter((day) => day.slots.length > 0)
            .map((day) => (
              <div key={day.dateKey} className="rounded-xl border border-line bg-canvas p-3.5">
                <p className="text-[0.8rem] font-semibold text-ink-900">{day.dateLabel}</p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  {day.slots.map((slot) => (
                    <label
                      key={slot.startISO}
                      className="cursor-pointer rounded-[6px] border border-line-strong bg-white px-2.5 py-1.5 text-[0.8rem] font-semibold text-ink-700 transition-colors has-[:checked]:border-accent-400 has-[:checked]:bg-accent-400 has-[:checked]:text-pine-950 has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-brand-500 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50"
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
      </div>
    </div>
  );
}
