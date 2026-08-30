"use client";

import { useActionState, useMemo, useState } from "react";
import { Check, TriangleAlert } from "lucide-react";
import { BookingCalendar } from "@/components/booking/calendar";
import { formatDayLabel, formatTimeRange } from "@/components/checkout/order-summary";
import { Button } from "@/components/ui/button";
import { Empty, Notice, Panel, Pill } from "@/components/ui/panel";
import { groupByPeriod, type Slot } from "@/lib/booking/slots";
import { scheduleOccurrenceAction } from "@/lib/group-actions";
import type { ActionState } from "@/lib/teacher-actions";
import { cn } from "@/lib/utils";

/**
 * Scheduling occurrences of a group gig.
 *
 * The picker is a smaller copy of `SlotPicker` (`src/components/checkout/`):
 * the same month grid (`BookingCalendar`) and the same period-grouped time
 * buttons, minus the time zone switcher, because the reader here is always
 * the teacher looking at their own calendar in their own zone rather than a
 * student who might be anywhere. `groupByPeriod` is the same pure function
 * `SlotPicker` uses, imported straight from the slot engine rather than
 * copied.
 *
 * The list beside it is not a courtesy: it is what tells a teacher whether a
 * time they are about to pick already clashes with a class they scheduled
 * last week, since the grid on the left cannot see an occurrence with no
 * seats sold yet (see this page's own doc comment for why).
 */

export type SchedulerOccurrenceStatus = "scheduled" | "live" | "completed" | "cancelled";

export type SchedulerOccurrence = {
  lessonSessionId: string;
  /** ISO UTC. */
  startsAt: string;
  /** ISO UTC. */
  endsAt: string;
  status: SchedulerOccurrenceStatus;
  seatCapacity: number;
  seatsTaken: number;
  seatsHeld: number;
  seatsRemaining: number;
};

export type GroupOccurrenceSchedulerProps = {
  gigId: string;
  gigTitle: string;
  durationMinutes: number;
  seatCapacity: number;
  /** The teacher's own IANA zone. Every time on this page is shown in it. */
  teacherTimezone: string;
  /** yyyy-MM-dd (teacher's zone) -> that day's open starts. */
  days: Record<string, Slot[]>;
  /** yyyy-MM-dd -> count, for the month grid. */
  counts: Record<string, number>;
  occurrences: SchedulerOccurrence[];
};

const EMPTY: ActionState = {};

const STATUS_LABEL: Record<SchedulerOccurrenceStatus, string> = {
  scheduled: "Scheduled",
  live: "In progress",
  completed: "Finished",
  cancelled: "Cancelled",
};

const STATUS_TONE: Record<SchedulerOccurrenceStatus, "neutral" | "ok" | "warn" | "muted"> = {
  scheduled: "ok",
  live: "warn",
  completed: "neutral",
  cancelled: "muted",
};

export function GroupOccurrenceScheduler({
  gigId,
  gigTitle,
  durationMinutes,
  seatCapacity,
  teacherTimezone,
  days,
  counts,
  occurrences,
}: GroupOccurrenceSchedulerProps) {
  const [state, formAction, pending] = useActionState(scheduleOccurrenceAction, EMPTY);

  const [dayKey, setDayKey] = useState<string | null>(null);
  const [startISO, setStartISO] = useState<string | null>(null);

  /* Clearing the pick after a successful schedule, without an effect.
     `useActionState` hands back a fresh object for every completed
     submission, so a change of identity is the signal one just finished,
     exactly the pattern `GigEditor` already uses. Left alone on a refusal,
     since a teacher told "you already teach something else then" wants their
     day and time still selected while they try another slot. */
  const [seen, setSeen] = useState<ActionState>(state);
  if (seen !== state) {
    setSeen(state);
    if (state.ok) {
      setStartISO(null);
    }
  }

  const availableDays = useMemo(() => Object.keys(days), [days]);
  const selectedDay =
    dayKey && (days[dayKey]?.length ?? 0) > 0 ? dayKey : (availableDays[0] ?? null);
  /* `days[selectedDay] ?? []` would mint a fresh empty array on every render
     whenever a day has no slots, which defeats `useMemo`'s own dependency
     check (a new array is a new dependency every time, so it would never
     actually memoise anything). Building the slot list INSIDE the memo, keyed
     on the stable `days` and `selectedDay` values instead, is what makes the
     memo real. */
  const periods = useMemo(
    () => groupByPeriod(selectedDay ? (days[selectedDay] ?? []) : []),
    [days, selectedDay],
  );
  const hasAnySlots = Object.keys(counts).length > 0;

  function onSelectDay(key: string) {
    setDayKey(key);
    setStartISO(null);
  }

  /* A lazy initializer, not a bare `Date.now()` in the render body: the latter
     is an impure call the React Compiler's purity rule refuses (two renders
     of the same props would sort occurrences differently), while a function
     passed to `useState` is only ever invoked once, at mount, which is the
     one place the rule allows reading the clock. Frozen for the component's
     life, matching how a fresh page load is already the boundary that matters
     here: nothing on this page needs the split to tick live. */
  const [now] = useState(() => Date.now());
  const upcoming = occurrences.filter(
    (occurrence) => occurrence.status !== "cancelled" && Date.parse(occurrence.startsAt) >= now,
  );
  const upcomingIds = new Set(upcoming.map((occurrence) => occurrence.lessonSessionId));
  const history = occurrences.filter(
    (occurrence) => !upcomingIds.has(occurrence.lessonSessionId),
  );

  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_360px] xl:gap-10">
      <div className="min-w-0">
        <Panel title="Schedule a class">
          <p className="text-[0.9rem] leading-relaxed text-ink-500">
            Pick a time from your own availability for {gigTitle}, a {durationMinutes}-minute
            class. Every seat shares a single room, so choose a time you can commit to:
            rescheduling once students have booked is a conversation with each of them, not a
            form.
          </p>

          <form action={formAction} className="mt-6 grid gap-5">
            <input type="hidden" name="gigId" value={gigId} />
            <input type="hidden" name="startISO" value={startISO ?? ""} />

            {state.error ? (
              <Notice tone="warn" icon={TriangleAlert} role="alert">
                {state.error}
              </Notice>
            ) : null}
            {state.ok ? (
              <Notice tone="ok" icon={Check} role="status">
                {state.ok}
              </Notice>
            ) : null}

            <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,320px)] lg:gap-8">
              <BookingCalendar
                availability={counts}
                value={selectedDay}
                onChange={onSelectDay}
              />

              <div className="min-w-0">
                {selectedDay ? (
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
                        <p className="text-[0.8rem] font-semibold text-ink-400">{group.period}</p>
                        <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2">
                          {group.slots.map((slot) => {
                            const isSelected = startISO === slot.start;
                            return (
                              <button
                                key={slot.start}
                                type="button"
                                onClick={() => setStartISO(slot.start)}
                                aria-pressed={isSelected}
                                className={cn(
                                  "h-11 rounded-xl border text-[0.875rem] font-medium transition-colors duration-200",
                                  isSelected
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
                      {selectedDay
                        ? "No open times left on that day. Try another one."
                        : hasAnySlots
                          ? "Choose a highlighted day to see the times on it."
                          : "You have no open times over the next few weeks. Set your availability first, from the Your availability page."}
                    </Empty>
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button type="submit" disabled={pending || !startISO}>
                {pending ? "Scheduling" : "Schedule this class"}
              </Button>
            </div>
          </form>
        </Panel>
      </div>

      <aside className="grid content-start gap-6">
        <Panel title="Upcoming classes">
          {upcoming.length === 0 ? (
            <Empty>
              Nothing scheduled yet. Pick a time on the left to open your first occurrence of{" "}
              {gigTitle}.
            </Empty>
          ) : (
            <ul className="grid gap-3">
              {upcoming.map((occurrence) => (
                <OccurrenceRow
                  key={occurrence.lessonSessionId}
                  occurrence={occurrence}
                  timezone={teacherTimezone}
                  seatCapacity={seatCapacity}
                />
              ))}
            </ul>
          )}
        </Panel>

        {history.length > 0 ? (
          <Panel title="Past and cancelled">
            <ul className="grid gap-3">
              {history.map((occurrence) => (
                <OccurrenceRow
                  key={occurrence.lessonSessionId}
                  occurrence={occurrence}
                  timezone={teacherTimezone}
                  seatCapacity={seatCapacity}
                />
              ))}
            </ul>
          </Panel>
        ) : null}
      </aside>
    </div>
  );
}

function OccurrenceRow({
  occurrence,
  timezone,
  seatCapacity,
}: {
  occurrence: SchedulerOccurrence;
  timezone: string;
  seatCapacity: number;
}) {
  const capacity = occurrence.seatCapacity || seatCapacity;
  return (
    <li className="rounded-xl border border-line bg-canvas p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[0.9rem] font-semibold text-ink-900">
            {formatDayLabel(occurrence.startsAt, timezone)}
          </p>
          <p className="mt-1 text-[0.8rem] text-ink-500">
            {formatTimeRange(occurrence.startsAt, occurrence.endsAt, timezone)}
          </p>
        </div>
        <Pill tone={STATUS_TONE[occurrence.status]}>{STATUS_LABEL[occurrence.status]}</Pill>
      </div>
      <p className="mt-2 text-[0.8rem] text-ink-400">
        {occurrence.seatsTaken} of {capacity} seats booked
        {occurrence.seatsHeld > 0
          ? `, ${occurrence.seatsHeld} more being paid for right now`
          : ""}
      </p>
    </li>
  );
}
