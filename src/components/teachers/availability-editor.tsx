"use client";

import { useActionState, useRef, useState } from "react";
import {
  CalendarOff,
  Check,
  Clock3,
  Info,
  Loader2,
  Plus,
  Trash2,
  TriangleAlert,
} from "lucide-react";

import { Field, Select, TextArea, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Empty, Notice, Panel, Pill } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import {
  addAvailabilityExceptionAction,
  deleteAvailabilityExceptionAction,
  saveAvailabilityAction,
  saveBookingPolicyAction,
} from "@/lib/availability-actions";
import { TIMEZONE_GROUPS, TIMEZONE_OPTIONS } from "@/lib/booking/timezones";
import type { ActionState } from "@/lib/teacher-actions";
import { cn } from "@/lib/utils";

/**
 * The availability editor.
 *
 * This is the first form in the codebase that adds and removes its own rows, so
 * two decisions are worth stating rather than leaving to be re-derived.
 *
 * The rows are controlled client state, not uncontrolled inputs. ActionState
 * carries no echo of what was submitted, so an uncontrolled dynamic form that
 * fails validation would come back with the teacher's rows gone. Each row also
 * carries a stable key that is NOT its array index: React reuses a DOM input
 * whose key matches, so index keys would leave the text of a deleted row
 * sitting in the row that took its place.
 *
 * The wire format is three repeated names zipped by index, which is the shape
 * the server's form parser reads. Field errors come back keyed by row index
 * (`rule_2_end`), so a message lands beside the row it belongs to instead of at
 * the top of a form with nine identical boxes.
 *
 * All three forms talk about wall clocks in the teacher's own zone. Nothing
 * here converts anything: the engine turns these minutes into instants, and the
 * student sees them on their own clock.
 */

/* ── What the page hands down ──────────────────────────────────────────────── */

export type WeeklyRuleRow = {
  id: string;
  /** 0 Sunday .. 6 Saturday, matching availability_rules.weekday. */
  weekday: number;
  /** "HH:mm" on a 24 hour clock. */
  start: string;
  /** "HH:mm". Midnight at the far end of the day arrives here as "00:00". */
  end: string;
  /** The zone this rule was written in, which need not be the current one. */
  timezone: string;
  isActive: boolean;
};

export type ExceptionRow = {
  id: string;
  /** yyyy-MM-dd, read on the teacher's own calendar. */
  date: string;
  /** Formatted on the server, so the client cannot disagree about it. */
  dateLabel: string;
  kind: "block" | "override";
  /** Null on a whole-day block. */
  start: string | null;
  end: string | null;
  note: string | null;
};

export type BookingSettings = {
  minNoticeHours: number;
  bookingHorizonDays: number;
  slotStepMinutes: number;
  timezone: string;
};

/* ── Small pieces, local to this editor ────────────────────────────────────── */

const EMPTY: ActionState = {};

/** Monday first, because that is how a teacher reads a week. */
const DAYS: readonly { value: number; label: string; short: string }[] = [
  { value: 1, label: "Monday", short: "Mon" },
  { value: 2, label: "Tuesday", short: "Tue" },
  { value: 3, label: "Wednesday", short: "Wed" },
  { value: 4, label: "Thursday", short: "Thu" },
  { value: 5, label: "Friday", short: "Fri" },
  { value: 6, label: "Saturday", short: "Sat" },
  { value: 0, label: "Sunday", short: "Sun" },
];

const NOTICE_CHOICES: readonly { value: number; label: string }[] = [
  { value: 0, label: "None, they can book the next slot" },
  { value: 2, label: "2 hours" },
  { value: 4, label: "4 hours" },
  { value: 6, label: "6 hours" },
  { value: 12, label: "12 hours" },
  { value: 24, label: "1 day" },
  { value: 48, label: "2 days" },
  { value: 72, label: "3 days" },
  { value: 168, label: "1 week" },
];

const HORIZON_CHOICES: readonly { value: number; label: string }[] = [
  { value: 7, label: "1 week" },
  { value: 14, label: "2 weeks" },
  { value: 30, label: "30 days" },
  { value: 60, label: "60 days" },
  { value: 90, label: "90 days" },
  { value: 120, label: "120 days" },
  { value: 180, label: "180 days" },
];

const STEP_CHOICES: readonly { value: number; label: string }[] = [
  { value: 5, label: "5 minutes" },
  { value: 10, label: "10 minutes" },
  { value: 15, label: "15 minutes" },
  { value: 20, label: "20 minutes" },
  { value: 30, label: "30 minutes" },
  { value: 60, label: "1 hour" },
];

function dayLabel(weekday: number) {
  return DAYS.find((day) => day.value === weekday)?.label ?? "That day";
}

/**
 * "09:00" as "9:00 AM".
 *
 * Written out rather than handed to Intl because this component renders on the
 * server too, and a locale-formatted time is one of the few things that can
 * come back differently on the client and tear the hydration.
 */
function clock12(value: string | null): string {
  if (!value) return "";
  const [rawHour, rawMinute] = value.split(":");
  const hour = Number(rawHour);
  const minute = Number(rawMinute);
  if (!Number.isFinite(hour) || !Number.isFinite(minute)) return value;
  const suffix = hour < 12 || hour === 24 ? "AM" : "PM";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return `${twelve}:${String(minute).padStart(2, "0")} ${suffix}`;
}

/** Minutes past midnight, or null. The editor's own copy of the clock parser. */
function minutesOf(value: string): number | null {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 0 && minutes <= 1440 ? minutes : null;
}

/**
 * How long a window runs, in minutes.
 *
 * A finish that reads earlier than the start is a window running past midnight,
 * which is exactly what the server does with it, so the summary agrees with
 * what gets saved.
 */
function windowMinutes(start: string, end: string): number {
  const from = minutesOf(start);
  const to = minutesOf(end);
  if (from === null || to === null) return 0;
  const closed = to <= from ? to + 1440 : to;
  return closed - from;
}

/** A select that always contains the stored value, even one we no longer offer. */
function choicesWith(
  choices: readonly { value: number; label: string }[],
  current: number,
  suffix: string,
) {
  if (choices.some((choice) => choice.value === current)) return choices;
  return [...choices, { value: current, label: `${current} ${suffix}` }].sort(
    (a, b) => a.value - b.value,
  );
}

/* ── The editor ────────────────────────────────────────────────────────────── */

type DraftRow = {
  /** Stable identity. Never the array index: React reuses inputs by key. */
  key: string;
  weekday: string;
  start: string;
  end: string;
  /** True only for a row the teacher just added, so it takes focus on mount. */
  fresh: boolean;
  /** The zone the saved row carried, for the note about a moved teacher. */
  timezone: string | null;
  wasPaused: boolean;
};

export function AvailabilityEditor({
  rules,
  exceptions,
  settings,
  today,
}: {
  rules: WeeklyRuleRow[];
  exceptions: ExceptionRow[];
  settings: BookingSettings;
  /** yyyy-MM-dd on the teacher's own calendar, so no date input offers yesterday. */
  today: string;
}) {
  const [weeklyState, saveWeekly, savingWeekly] = useActionState(saveAvailabilityAction, EMPTY);
  const [settingsState, saveSettings, savingSettings] = useActionState(
    saveBookingPolicyAction,
    EMPTY,
  );
  const [exceptionState, addException, addingException] = useActionState(
    addAvailabilityExceptionAction,
    EMPTY,
  );

  const [rows, setRows] = useState<DraftRow[]>(() =>
    rules.map((rule, index) => ({
      /* Seeded from the index deliberately: these keys must be identical on the
         server render and the first client render, and every key minted after
         that comes from the counter below. */
      key: `saved-${index}`,
      weekday: String(rule.weekday),
      start: rule.start,
      end: rule.end,
      fresh: false,
      timezone: rule.timezone,
      wasPaused: !rule.isActive,
    })),
  );

  const nextKey = useRef(0);
  const [exceptionKind, setExceptionKind] = useState<"block" | "override">("block");

  /* Clearing the exception form after it succeeds, without an effect.
     useActionState hands back a fresh object for every completed submission, so
     a change of identity is the signal that one just finished. Remounting the
     form by key is what resets its uncontrolled inputs. */
  const [seenException, setSeenException] = useState<ActionState>(exceptionState);
  const [exceptionFormKey, setExceptionFormKey] = useState(0);
  if (seenException !== exceptionState) {
    setSeenException(exceptionState);
    if (exceptionState.ok) {
      setExceptionFormKey((value) => value + 1);
      setExceptionKind("block");
    }
  }

  const weeklyErrors = weeklyState.fieldErrors ?? {};
  const settingsErrors = settingsState.fieldErrors ?? {};
  const exceptionErrors = exceptionState.fieldErrors ?? {};

  const totalMinutes = rows.reduce((sum, row) => sum + windowMinutes(row.start, row.end), 0);
  const totalHours = Math.round((totalMinutes / 60) * 10) / 10;

  /* Only worth saying something about when a rule really was written elsewhere,
     which happens after a teacher moves country. */
  const movedZones = [
    ...new Set(
      rows
        .map((row) => row.timezone)
        .filter((zone): zone is string => Boolean(zone) && zone !== settings.timezone),
    ),
  ];
  const paused = rows.filter((row) => row.wasPaused).length;

  const listedZone = TIMEZONE_OPTIONS.some((zone) => zone.id === settings.timezone);

  function addRow() {
    nextKey.current += 1;
    const last = rows[rows.length - 1];
    setRows((current) => [
      ...current,
      {
        key: `new-${nextKey.current}`,
        /* Carried over from the row above, because a teacher adding a second
           window almost always wants the same day again. */
        weekday: last?.weekday ?? "1",
        start: last?.end ?? "09:00",
        end: "",
        fresh: true,
        timezone: null,
        wasPaused: false,
      },
    ]);
  }

  function removeRow(key: string) {
    setRows((current) => current.filter((row) => row.key !== key));
  }

  function setRow(key: string, patch: Partial<DraftRow>) {
    setRows((current) => current.map((row) => (row.key === key ? { ...row, ...patch } : row)));
  }

  return (
    <div className="grid gap-6">
      <Reveal>
        <Notice tone="info" icon={Clock3} title="You write your hours once, on your own clock">
          Set the times you are happy to teach and students pick from inside them, each seeing the
          times on their own clock. A time is offered only while it is free, so a booking closes it
          for everybody straight away.
        </Notice>
      </Reveal>

      {/* ── The weekly grid ──────────────────────────────────────────────── */}

      <Reveal delay={0.06}>
        <Panel title="The hours you teach, week after week">
          {weeklyState.error ? (
            <div className="mb-5">
              <Notice tone="warn" icon={TriangleAlert}>
                {weeklyState.error}
              </Notice>
            </div>
          ) : null}
          {weeklyState.ok ? (
            <div className="mb-5">
              <Notice tone="ok" icon={Check}>
                {weeklyState.ok}
              </Notice>
            </div>
          ) : null}

          {movedZones.length > 0 ? (
            <div className="mb-5">
              <Notice tone="info" icon={Info}>
                Some of these windows were written while your time zone was{" "}
                {movedZones.join(", ")}, and they are still read on that clock. Saving this form
                rewrites all of them on your current zone, {settings.timezone}.
              </Notice>
            </div>
          ) : null}

          {paused > 0 ? (
            <div className="mb-5">
              <Notice tone="info" icon={Info}>
                {paused === 1
                  ? "One of these windows is switched off at the moment, so no student can see it. Saving this form turns it back on. Remove it instead if you no longer teach then."
                  : `${paused} of these windows are switched off at the moment, so no student can see them. Saving this form turns them back on. Remove them instead if you no longer teach then.`}
              </Notice>
            </div>
          ) : null}

          <form action={saveWeekly} className="grid gap-4">
            {rows.length === 0 ? (
              <Empty>
                Your week is empty, so nobody can book a time with you. Add a window for each
                stretch you are happy to teach, and add more than one on a day if you take a break
                in the middle.
              </Empty>
            ) : (
              <ul className="grid gap-4">
                {rows.map((row, index) => {
                  const base = `rule-${row.key}`;
                  const weekdayError = weeklyErrors[`rule_${index}_weekday`];
                  const startError = weeklyErrors[`rule_${index}_start`];
                  const endError = weeklyErrors[`rule_${index}_end`];
                  const length = windowMinutes(row.start, row.end);

                  return (
                    <li key={row.key}>
                      <fieldset
                        className={cn(
                          "rounded-xl border bg-canvas p-4 sm:p-5",
                          weekdayError || startError || endError
                            ? "border-brand-400"
                            : "border-line",
                        )}
                      >
                        <legend className="sr-only">Teaching window {index + 1}</legend>

                        <div className="grid gap-4 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]">
                          <Field
                            label="Day"
                            htmlFor={`${base}-weekday`}
                            error={weekdayError}
                          >
                            <Select
                              id={`${base}-weekday`}
                              name="rule_weekday"
                              value={row.weekday}
                              autoFocus={row.fresh}
                              onChange={(event) =>
                                setRow(row.key, { weekday: event.target.value })
                              }
                              error={weekdayError}
                            >
                              {DAYS.map((day) => (
                                <option key={day.value} value={day.value}>
                                  {day.label}
                                </option>
                              ))}
                            </Select>
                          </Field>

                          <Field label="From" htmlFor={`${base}-start`} error={startError}>
                            <TextInput
                              id={`${base}-start`}
                              name="rule_start"
                              type="time"
                              step={300}
                              required
                              value={row.start}
                              onChange={(event) => setRow(row.key, { start: event.target.value })}
                              error={startError}
                            />
                          </Field>

                          <Field label="Until" htmlFor={`${base}-end`} error={endError}>
                            <TextInput
                              id={`${base}-end`}
                              name="rule_end"
                              type="time"
                              step={300}
                              required
                              value={row.end}
                              onChange={(event) => setRow(row.key, { end: event.target.value })}
                              error={endError}
                            />
                          </Field>
                        </div>

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
                          <p className="text-[0.8rem] text-ink-500">
                            {length > 0
                              ? `${dayLabel(Number(row.weekday))}, ${clock12(row.start)} to ${clock12(row.end)}, ${formatLength(length)}.`
                              : "Fill in both times to see how long this window runs."}
                            {row.wasPaused ? " Switched off at the moment." : ""}
                          </p>

                          <button
                            type="button"
                            onClick={() => removeRow(row.key)}
                            aria-label={`Remove the ${dayLabel(Number(row.weekday))} window starting at ${clock12(row.start) || "no time yet"}`}
                            className="inline-flex items-center gap-2 text-[0.85rem] font-semibold text-ink-500 underline-offset-4 transition-colors hover:text-ink-900 hover:underline"
                          >
                            <Trash2 className="size-4" /> Remove
                          </button>
                        </div>
                      </fieldset>
                    </li>
                  );
                })}
              </ul>
            )}

            <div>
              <Button type="button" variant="outline" size="sm" onClick={addRow}>
                <Plus className="size-4" /> Add a window
              </Button>
            </div>

            <p className="text-[0.8rem] leading-relaxed text-ink-400">
              Times are on your own clock, {settings.timezone}. A finish earlier than the start
              means the window runs past midnight, so 8:00 PM until 12:00 AM is a four hour
              evening.
            </p>

            <div className="flex flex-wrap items-center gap-4 border-t border-line pt-5">
              <Button type="submit" disabled={savingWeekly}>
                {savingWeekly ? (
                  <>
                    <Loader2 className="size-4 animate-spin" /> Saving
                  </>
                ) : (
                  "Save these hours"
                )}
              </Button>
              {totalMinutes > 0 ? (
                <p className="text-[0.85rem] text-ink-500">
                  That is about {totalHours} {totalHours === 1 ? "hour" : "hours"} a week.
                </p>
              ) : null}
            </div>
          </form>
        </Panel>
      </Reveal>

      {/* ── Exceptions ───────────────────────────────────────────────────── */}

      <Reveal delay={0.12}>
        <Panel title="Days off and one-off changes">
          <p className="text-[0.9rem] leading-relaxed text-ink-500">
            Your weekly hours run until you say otherwise. Use this for a holiday, a day you finish
            early, or a Saturday you are free for once. A blocked day always wins, so if a date has
            both a block and different hours, the day is off.
          </p>

          {exceptions.length === 0 ? (
            <div className="mt-5">
              <Empty>Nothing coming up. Your weekly hours apply to every date.</Empty>
            </div>
          ) : (
            <ul className="mt-5 grid gap-3">
              {exceptions.map((exception) => {
                const wholeDay = exception.kind === "block" && !exception.start;
                const window =
                  exception.start && exception.end
                    ? `${clock12(exception.start)} to ${clock12(exception.end)}`
                    : "";

                return (
                  <li
                    key={exception.id}
                    className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 rounded-xl border border-line bg-canvas p-4 sm:p-5"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-3">
                        <p className="text-[0.9375rem] font-semibold text-ink-900">
                          {exception.dateLabel}
                        </p>
                        {wholeDay ? (
                          <Pill tone="warn">Day off</Pill>
                        ) : exception.kind === "block" ? (
                          <Pill tone="warn">Part of the day blocked</Pill>
                        ) : (
                          <Pill tone="neutral">Different hours</Pill>
                        )}
                      </div>
                      <p className="mt-1.5 text-[0.85rem] leading-relaxed text-ink-500">
                        {wholeDay
                          ? "Nobody can book you on this date."
                          : exception.kind === "block"
                            ? `Blocked from ${window}. The rest of the day follows your weekly hours.`
                            : `Open ${window} instead of your usual hours.`}
                        {exception.note ? ` ${exception.note}` : ""}
                      </p>
                    </div>

                    <form action={deleteAvailabilityExceptionAction}>
                      <input type="hidden" name="exceptionId" value={exception.id} />
                      <button
                        type="submit"
                        aria-label={`Remove the change on ${exception.dateLabel}`}
                        className="inline-flex items-center gap-2 text-[0.85rem] font-semibold text-ink-500 underline-offset-4 transition-colors hover:text-ink-900 hover:underline"
                      >
                        <Trash2 className="size-4" /> Remove
                      </button>
                    </form>
                  </li>
                );
              })}
            </ul>
          )}

          {exceptionState.error ? (
            <div className="mt-5">
              <Notice tone="warn" icon={TriangleAlert}>
                {exceptionState.error}
              </Notice>
            </div>
          ) : null}
          {exceptionState.ok ? (
            <div className="mt-5">
              <Notice tone="ok" icon={Check}>
                {exceptionState.ok}
              </Notice>
            </div>
          ) : null}

          <form
            key={exceptionFormKey}
            action={addException}
            className="mt-6 grid gap-5 border-t border-line pt-6"
          >
            <div className="grid gap-5 sm:grid-cols-2">
              <Field
                label="Which date?"
                htmlFor="exception-date"
                required
                error={exceptionErrors.exception_date}
              >
                <TextInput
                  id="exception-date"
                  name="exception_date"
                  type="date"
                  required
                  min={today}
                  defaultValue=""
                  error={exceptionErrors.exception_date}
                />
              </Field>

              <Field label="What is changing?" htmlFor="exception-kind">
                <Select
                  id="exception-kind"
                  name="exception_kind"
                  value={exceptionKind}
                  onChange={(event) =>
                    setExceptionKind(event.target.value === "override" ? "override" : "block")
                  }
                >
                  <option value="block">I am not available</option>
                  <option value="override">I am working different hours</option>
                </Select>
              </Field>

              <Field
                label="From"
                htmlFor="exception-start"
                required={exceptionKind === "override"}
                error={exceptionErrors.exception_start}
                hint={
                  exceptionKind === "override"
                    ? "The hours you are open on that date instead of your usual ones."
                    : "Leave both times empty to take the whole day off."
                }
              >
                <TextInput
                  id="exception-start"
                  name="exception_start"
                  type="time"
                  step={300}
                  required={exceptionKind === "override"}
                  defaultValue=""
                  error={exceptionErrors.exception_start}
                />
              </Field>

              <Field
                label="Until"
                htmlFor="exception-end"
                required={exceptionKind === "override"}
                error={exceptionErrors.exception_end}
              >
                <TextInput
                  id="exception-end"
                  name="exception_end"
                  type="time"
                  step={300}
                  required={exceptionKind === "override"}
                  defaultValue=""
                  error={exceptionErrors.exception_end}
                />
              </Field>

              <Field
                className="sm:col-span-2"
                label="A note for yourself"
                htmlFor="exception-note"
                hint="Optional, and only you ever see it."
              >
                <TextArea
                  id="exception-note"
                  name="exception_note"
                  rows={2}
                  maxLength={300}
                  defaultValue=""
                  placeholder="School holidays"
                />
              </Field>
            </div>

            <div>
              <Button type="submit" variant="outline" disabled={addingException}>
                {addingException ? (
                  <>
                    <Loader2 className="size-4 animate-spin" /> Saving
                  </>
                ) : (
                  <>
                    <CalendarOff className="size-4" /> Add this change
                  </>
                )}
              </Button>
            </div>
          </form>
        </Panel>
      </Reveal>

      {/* ── Settings ─────────────────────────────────────────────────────── */}

      <Reveal delay={0.18}>
        <Panel title="How students may book you">
          {settingsState.error ? (
            <div className="mb-5">
              <Notice tone="warn" icon={TriangleAlert}>
                {settingsState.error}
              </Notice>
            </div>
          ) : null}
          {settingsState.ok ? (
            <div className="mb-5">
              <Notice tone="ok" icon={Check}>
                {settingsState.ok}
              </Notice>
            </div>
          ) : null}

          <form action={saveSettings} className="grid gap-5">
            <div className="grid gap-5 sm:grid-cols-2">
              <Field
                label="How much notice do you need?"
                htmlFor="min-notice"
                error={settingsErrors.min_notice_hours}
                hint="Times closer than this are not offered at all."
              >
                <Select
                  id="min-notice"
                  name="min_notice_hours"
                  defaultValue={String(settings.minNoticeHours)}
                  error={settingsErrors.min_notice_hours}
                >
                  {choicesWith(NOTICE_CHOICES, settings.minNoticeHours, "hours").map((choice) => (
                    <option key={choice.value} value={choice.value}>
                      {choice.label}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field
                label="How far ahead may they book?"
                htmlFor="booking-horizon"
                error={settingsErrors.booking_horizon_days}
                hint="Nothing past this shows on your calendar yet."
              >
                <Select
                  id="booking-horizon"
                  name="booking_horizon_days"
                  defaultValue={String(settings.bookingHorizonDays)}
                  error={settingsErrors.booking_horizon_days}
                >
                  {choicesWith(HORIZON_CHOICES, settings.bookingHorizonDays, "days").map(
                    (choice) => (
                      <option key={choice.value} value={choice.value}>
                        {choice.label}
                      </option>
                    ),
                  )}
                </Select>
              </Field>

              <Field
                label="Gap between one start and the next"
                htmlFor="slot-step"
                error={settingsErrors.slot_step_minutes}
                hint="A 60 minute lesson with a 30 minute gap can start at 4:00, 4:30 or 5:00."
              >
                <Select
                  id="slot-step"
                  name="slot_step_minutes"
                  defaultValue={String(settings.slotStepMinutes)}
                  error={settingsErrors.slot_step_minutes}
                >
                  {STEP_CHOICES.map((choice) => (
                    <option key={choice.value} value={choice.value}>
                      {choice.label}
                    </option>
                  ))}
                </Select>
              </Field>

              <Field
                label="Your time zone"
                htmlFor="availability-timezone"
                error={settingsErrors.timezone}
                /* R9, said plainly rather than discovered. Exception dates and
                   one-off hours carry no zone of their own and are read on the
                   profile's, so changing this moves them; a weekly rule stores
                   the zone it was written in and does not move. */
                hint="Changing this re-reads your blocked days and one-off hours on the new clock, while weekly hours you have already saved keep the zone they were written in."
              >
                <Select
                  id="availability-timezone"
                  name="timezone"
                  defaultValue={settings.timezone}
                  error={settingsErrors.timezone}
                >
                  {listedZone ? null : (
                    <option value={settings.timezone}>{settings.timezone}</option>
                  )}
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
            </div>

            <div className="border-t border-line pt-5">
              <Button type="submit" disabled={savingSettings}>
                {savingSettings ? (
                  <>
                    <Loader2 className="size-4 animate-spin" /> Saving
                  </>
                ) : (
                  "Save these settings"
                )}
              </Button>
            </div>
          </form>
        </Panel>
      </Reveal>
    </div>
  );
}

/** "3 hours", "90 minutes", "1 hour 30 minutes". */
function formatLength(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (hours === 0) return `${rest} minutes`;
  const hourPart = `${hours} ${hours === 1 ? "hour" : "hours"}`;
  return rest === 0 ? hourPart : `${hourPart} ${rest} minutes`;
}
