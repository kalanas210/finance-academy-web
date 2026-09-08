"use client";

import { useActionState } from "react";
import { Check, CircleAlert, CircleCheck, Loader2 } from "lucide-react";

import { Field, Select, TextArea, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import {
  cancelOrderSessionAction,
  scheduleOrderSessionAction,
  type ActionState,
} from "@/lib/admin-scheduling-actions";
import { TeacherAvailabilityCalendar, type CalendarDay } from "@/components/admin/teacher-availability-calendar";

/**
 * Teacher picker, hours, window picker and submit, in one panel.
 *
 * Two forms, deliberately. Changing the teacher or the hours changes WHICH
 * duration the calendar grid has to be generated for, and that grid is
 * computed server-side (`teacherCalendarWindow` + `generateTeacherSlots`) by
 * the page reading these two as `searchParams` - so the filter row is a
 * plain `method="get"` form with no JS at all, and picking a new teacher or
 * hours re-renders the page with a fresh grid. The second form is the actual
 * write: it posts straight to `scheduleOrderSessionAction`, carries the
 * teacher/hours the grid was generated for as hidden fields (never the
 * filter row's own live values, which is what makes the "the server
 * re-validates whatever the admin clicked" story actually true), and shows
 * its own pending/error/success state the way every other admin decision
 * form on this site already does.
 *
 * The filter row carries the hours twice on purpose: as a number input named
 * `hours` and as quick-pick submit buttons named `hoursPick`, which the page
 * reads first. Both are ordinary submissions of the same GET form, so no JS
 * arrived with them and the grid is still generated server-side for whatever
 * duration came back in the URL. The window's own paging (`windowOffset`
 * hidden, `windowShift` on the Earlier / Later buttons) is a third pair in the
 * same row and works the same way, so every control that changes WHAT the
 * grid shows lives in the one no-JS GET form and nothing else does.
 */

const EMPTY: ActionState = {};

/**
 * The hour blocks offered as one-click picks, smallest first.
 *
 * This is the whole set that is ever considered; what renders is this list
 * narrowed to what is really left on the order, with the remainder itself
 * always appended - so the row can never offer three hours against an order
 * that has two on it, and an order with half an hour left offers exactly one
 * pick. Widen the set here rather than at the call site, so the "never offer
 * an amount the server would refuse" narrowing stays in one place.
 */
const QUICK_HOURS = [1, 2, 3];

/**
 * How close two hour figures have to be to count as the same figure.
 *
 * ONE constant for both comparisons below, which is the whole point. The
 * armed-pick test was already float tolerant and the de-duplication beside it
 * compared raw floats, so the comment claiming the dedupe is what stops "3
 * hours" and "All 3 hours left" both appearing was true only by luck: every
 * hour value this product produces today is a multiple of 0.5 and therefore an
 * exact binary float. `scheduleOrderSessionAction` validates hours as finite
 * and positive with no step check, so a hand-edited `?hours=1.7` writes a
 * non-dyadic value into `order_sessions.hours`, `hoursSummaryForOrder`
 * subtracts it in JS, and `maxHours` comes back as 3.0000000000000004 - at
 * which point a raw `<` renders both buttons. Same number, same tolerance,
 * same answer. */
const HOURS_TOLERANCE = 0.001;

/** `numeric(6,2)` hours reach the browser as JS numbers, so 2.5 has to render
    as "2.5" while 3 must not render as "3.00". Rounding to two places also
    absorbs the float dust a subtraction like 6 - 3.5 - 0.1 leaves behind. */
function formatHours(value: number) {
  return String(Math.round(value * 100) / 100);
}

function hoursLabel(value: number) {
  /* Pluralised on the same tolerance the picks compare with, not on `=== 1`.
     A raw identity test here would be the one place F7's own scenario still
     bit: a remainder of 1.0000000000000002 prints as "1" through formatHours
     and then reads "1 hours". One number, said one way, is the whole point of
     this helper existing. */
  return `${formatHours(value)} hour${Math.abs(value - 1) < HOURS_TOLERANCE ? "" : "s"}`;
}

export function ScheduleSessionForm({
  orderId,
  reference,
  teachers,
  selectedTeacherProfileId,
  hours,
  maxHours,
  days,
  windowOffset,
  windowLabel,
  canPageLater,
}: {
  orderId: string;
  reference: string;
  teachers: { teacherProfileId: string; displayName: string; slug: string }[];
  selectedTeacherProfileId: string | null;
  hours: number;
  maxHours: number;
  days: CalendarDay[];
  /** Which page of the calendar `days` was generated for, in whole windows
      from today. Carried back out as a hidden field so the other controls in
      this row do not reset it. */
  windowOffset: number;
  /** "29 Sep to 12 Oct", the range `days` covers, in the teacher's own zone. */
  windowLabel: string;
  /** False on the last window the slot engine's horizon can hold anything in. */
  canPageLater: boolean;
}) {
  const [state, formAction, pending] = useActionState(scheduleOrderSessionAction, EMPTY);
  const errors = state.fieldErrors ?? {};

  /* Strictly below `maxHours`, then `maxHours` appended: that is what stops
     "3 hours" and "All 3 hours left" both appearing on an order with exactly
     three hours on it, without a second de-duplication pass. The tolerance is
     the one `HOURS_TOLERANCE` the armed test below uses - see its comment for
     the value that makes a raw `<` wrong. The Set is belt and braces for the
     same thing. */
  const quickPicks = Array.from(
    new Set([...QUICK_HOURS.filter((value) => value < maxHours - HOURS_TOLERANCE), maxHours]),
  ).sort((a, b) => a - b);

  return (
    <div className="grid gap-6">
      {state.error ? (
        <Notice tone="warn" icon={CircleAlert} role="alert">
          {state.error}
        </Notice>
      ) : null}
      {state.ok ? (
        <Notice tone="ok" icon={CircleCheck} role="status">
          {state.ok}
        </Notice>
      ) : null}

      {/* `@container`, not `sm:`. This panel is the order page's aside, which
          is a FIXED 380px column from lg up and a full-width row below it - so
          one viewport width means "narrow" here and "wide" here on the very
          same screen, and a viewport breakpoint cannot tell those two apart.
          `sm:grid-cols-[minmax(0,1fr)_140px_auto]` therefore resolved true on
          every desktop and crushed a select, a number input and a button into
          the roughly 316px this panel really has inside its own padding: the
          teacher label clipped to "Te", the input over the select, the hint
          colliding with the button. A container query asks the only question
          that matters - how wide is the box these three controls are in - so
          the row returns the moment the aside collapses to a full-width
          column and never appears inside the 380px one.

          Stacking all three unconditionally was the other candidate and it is
          not wrong, only worse: below lg this panel is close to 800px wide,
          and three stacked full-width controls waste most of it. Verified
          against this repo's own Tailwind 4.3.3 by compiling these exact
          class names rather than trusting v4 syntax from memory: `@container`
          emits `container-type: inline-size`, and `@lg:` emits
          `@container (width >= 32rem)`. Take the `@container` off this form
          and every `@lg:` below has nothing to measure, so the row stays
          stacked at every width - still legible, but permanently narrow. */}
      <form method="get" className="@container grid gap-4">
        {/* Where the grid currently is, carried on every submission of this
            row. Without it a quick pick or a change of teacher would drop the
            offset out of the URL and jump the admin back to today, which is
            the opposite of what somebody four weeks into a six week plan
            wants. A hidden input rather than links on the paging buttons, for
            the same reason the quick picks are submits: a link throws away an
            unsubmitted change to the teacher select above it. */}
        <input type="hidden" name="windowOffset" value={windowOffset} />

        <div className="grid gap-4 @lg:grid-cols-[minmax(0,1fr)_7.5rem_auto] @lg:items-end">
          <Field label="Teacher" htmlFor="teacherProfileId">
            <Select
              id="teacherProfileId"
              name="teacherProfileId"
              defaultValue={selectedTeacherProfileId ?? ""}
            >
              <option value="" disabled>
                Choose a teacher
              </option>
              {teachers.map((teacher) => (
                <option key={teacher.teacherProfileId} value={teacher.teacherProfileId}>
                  {teacher.displayName}
                </option>
              ))}
            </Select>
          </Field>

          {/* The `hint` is deliberately gone. "Up to N left" hung under this
              one control, which is what made `items-end` drop the button a
              whole line below the two fields and let the hint run into it at
              380px. The same fact is now stated once, as a sentence, under
              the quick picks - where it is about the decision rather than
              about the input. */}
          <Field label="Hours" htmlFor="hours-filter">
            <TextInput
              id="hours-filter"
              name="hours"
              type="number"
              min={0.5}
              max={maxHours}
              step={0.5}
              defaultValue={hours}
            />
          </Field>

          <Button type="submit" variant="outline" size="md" className="w-full @lg:w-auto">
            Show availability
          </Button>
        </div>

        {/* Quick picks, beside the number input rather than instead of it.
            Booking less than the whole order was already possible - type a
            number, press Show availability - but nothing on screen said so,
            and an admin who never discovers it books the whole order every
            time. These are submit buttons in the SAME GET form, which is what
            makes them carry whichever teacher is currently chosen in the
            select above; plain links to `?hours=` would have thrown away an
            unsubmitted change to that select, and lifting the value into
            client state would have broken the no-JS filter row the
            server-rendered grid depends on. The list is narrowed to what is
            really left, so a pick can never propose an amount
            `scheduleOrderSessionAction` would refuse, and the armed one wears
            the lemon border and pale lemon fill the design system already uses
            for a chosen thing. It is deliberately NOT `variant="primary"`.
            Primary is lemon fill with pine text, this house's single
            call-to-action treatment, and it is what the "Schedule this N hour
            session" button below wears: two of those in a 316px panel put a
            lemon pill that only re-submits the URL already loaded directly
            above the lemon bar that actually commits hours. Lemon still means
            "this one" here, but lemon FILL stays unique to the control that
            spends the order. `aria-current` carries the state as well, so it
            is never colour alone.

            The row is skipped entirely when it holds a single pick: that pick
            is always "All N left", it is always already armed, pressing it
            re-loads the page it is on, and the sentence directly below
            already states the same figure in words. The number input above
            stays for everything the picks do not cover, half hours included. */}
        {quickPicks.length > 1 ? (
          <div>
            <p className="mb-2 text-[0.8rem] font-semibold text-ink-700">Quick pick</p>
            <div className="flex flex-wrap gap-2">
              {quickPicks.map((value) => {
                /* Float-tolerant, because `hours` has been through `Math.min`
                   against a `numeric(6,2)` sum. */
                const current = Math.abs(value - hours) < HOURS_TOLERANCE;
                return (
                  <Button
                    key={value}
                    type="submit"
                    name="hoursPick"
                    value={value}
                    variant="outline"
                    size="sm"
                    aria-current={current ? "true" : undefined}
                    className={
                      current
                        ? "border-accent-400 bg-accent-50 text-ink-900 hover:border-accent-400 hover:text-ink-900"
                        : undefined
                    }
                  >
                    {/* A tick, not only a tint. Lemon on warm paper is a brand
                        constraint the whole site lives with, and accent-50
                        against the panel's white measures about 1.03:1 - real
                        enough for someone looking for it, invisible to someone
                        glancing. aria-current already carries the state to a
                        screen reader; this carries it to an eye without asking
                        the palette to do something it cannot. */}
                    {current ? <Check className="size-3.5" /> : null}
                    {/* `hoursLabel`, the same words the sentence below uses.
                        The old `${formatHours(value)}h` dropped the unit and
                        the tail cases these picks exist to reach read badly
                        for it: one hour left offered "All 1 left" directly
                        above a sentence saying "1 hour", and half an hour
                        offered "All 0.5 left" above "0.5 hours". One number,
                        two vocabularies, in a panel whose whole job is saying
                        what one click costs. `===` rather than the tolerance
                        on purpose: `maxHours` is appended to the list
                        verbatim, so this is an identity test against that one
                        element, and the filter above already guarantees every
                        other entry sits at least a tolerance below it. */}
                    {value === maxHours ? `All ${hoursLabel(value)} left` : hoursLabel(value)}
                  </Button>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Paging, and it is not a nicety: the grid now renders exactly the
            window whose occupancy was loaded, so without these buttons weeks
            four to six of a six week plan would be unreachable - which is the
            very plan the one-hour default exists to make possible. Submits in
            this same GET form, carrying a DELTA (`windowShift`) applied to the
            hidden `windowOffset` above rather than an absolute value under
            that same name, so one submission never carries two values for one
            field. They sit at the foot of the filter row rather than beside
            the grid because the grid is in the other form, and a control that
            changes what the server generates has to be in this one. */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <p className="text-[0.8rem] font-semibold text-ink-700">{windowLabel}</p>
          <div className="flex gap-2">
            <Button
              type="submit"
              name="windowShift"
              value="-1"
              variant="outline"
              size="sm"
              disabled={windowOffset === 0}
            >
              Earlier
            </Button>
            <Button
              type="submit"
              name="windowShift"
              value="1"
              variant="outline"
              size="sm"
              disabled={!canPageLater}
            >
              Later
            </Button>
          </div>
        </div>
      </form>

      {/* What one click costs, in words, before the click rather than after
          it. "available" is deliberately the hours ring's own word for this
          number (`HoursRing`, src/components/orders/hours-ring.tsx, whose
          legend reads Completed / Booked / Held / Available and whose figures
          come from the same `hoursSummaryForOrder`), so this sentence and the
          ring in the main column describe one quantity in one vocabulary
          rather than two the reader has to reconcile.

          The id is not decoration. `TextInput` calls `describedBy(props.id,
          error, ...)` (src/components/booking/fields.tsx), which returns
          `<id>-hint` whenever the control has an id and no error, whether or
          not a hint was ever passed - so dropping the "Up to N left" hint
          from the Hours field left that input advertising
          `aria-describedby="hours-filter-hint"` pointing at nothing. Owning
          that id here resolves the existing wiring to the sentence that
          replaced the hint, which is a better description than the hint was,
          for one attribute. The alternative was restoring the hint and paying
          back the layout cost that removing it bought. `describedBy` itself is
          deliberately NOT changed: it is a shared primitive used across the
          whole site, and the same dangling reference exists on the Teacher
          select above (`teacherProfileId-hint`) and predates this panel.
          Widening the fix to that primitive is its own change with its own
          blast radius. */}
      <p id="hours-filter-hint" className="text-[0.85rem] leading-relaxed text-ink-500">
        This books <span className="font-semibold text-ink-900">{hoursLabel(hours)}</span> of the{" "}
        <span className="font-semibold text-ink-900">{hoursLabel(maxHours)}</span> still available
        on this order.
      </p>

      {selectedTeacherProfileId ? (
        <form action={formAction} className="grid gap-4">
          <input type="hidden" name="orderId" value={orderId} />
          <input type="hidden" name="reference" value={reference} />
          <input type="hidden" name="teacherProfileId" value={selectedTeacherProfileId} />
          <input type="hidden" name="hours" value={hours} />

          <div>
            <p className="mb-2.5 text-[0.8rem] font-semibold text-ink-700">Pick a time</p>
            <TeacherAvailabilityCalendar days={days} name="startsAt" disabled={pending} />
            {errors.startsAt ? (
              <p className="mt-1.5 text-[0.78rem] font-medium text-red-600">{errors.startsAt}</p>
            ) : null}
          </div>

          {/* `scheduleOrderSessionAction` returns `fieldErrors.hours` on two
              branches - "Enter how many hours this session covers." and "Only
              N hours are left on this order." - and neither sets
              `state.error`, so before this the Notice at the top of the panel
              did not render either: the spinner stopped, nothing changed on
              screen, and no session was created. Rendering it here reads no
              value from the GET filter row, adds no hidden field and changes
              nothing about what is submitted, so the two forms stay as
              separate as they were; `errors` is the write form's own action
              state and this is the write form's own subtree. The one hour
              default makes the second branch far more reachable than it was,
              because scheduling now runs an order down over several
              submissions instead of spending it in one. */}
          {errors.hours ? (
            <p className="text-[0.78rem] font-medium text-red-600">{errors.hours}</p>
          ) : null}

          <Button type="submit" size="md" disabled={pending} className="w-full">
            {pending ? (
              <>
                <Loader2 className="size-4 animate-spin" /> Scheduling
              </>
            ) : (
              /* `hoursLabel`, so the button, the consequence sentence above it
                 and the quick picks all say one quantity one way. This read
                 "Schedule this 0.5 hour session" while the line above it said
                 "0.5 hours", which is exactly the two-vocabularies defect the
                 rest of this panel was cleaned up to remove. */
              `Schedule ${hoursLabel(hours)}`
            )}
          </Button>
        </form>
      ) : (
        <p className="text-[0.9rem] text-ink-500">Choose a teacher to see their availability.</p>
      )}
    </div>
  );
}

/**
 * Cancels one already-scheduled `order_sessions` row, in its own small
 * panel beside that row in the session list. Same `useActionState` shape as
 * `ScheduleSessionForm` above, kept in this file rather than a third new
 * component since the S11 contract's file-ownership table gives Build A this
 * whole file, not this one export.
 */
export function CancelOrderSessionForm({
  orderSessionId,
  reference,
}: {
  orderSessionId: string;
  reference: string;
}) {
  const [state, formAction, pending] = useActionState(cancelOrderSessionAction, EMPTY);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="grid gap-3">
      {state.error ? (
        <Notice tone="warn" icon={CircleAlert} role="alert">
          {state.error}
        </Notice>
      ) : null}
      {state.ok ? (
        <Notice tone="ok" icon={CircleCheck} role="status">
          {state.ok}
        </Notice>
      ) : null}

      <input type="hidden" name="orderSessionId" value={orderSessionId} />
      <input type="hidden" name="reference" value={reference} />

      <Field
        label="Reason"
        htmlFor={`cancel-reason-${orderSessionId}`}
        error={errors.cancellationReason}
      >
        <TextArea
          id={`cancel-reason-${orderSessionId}`}
          name="cancellationReason"
          rows={2}
          error={errors.cancellationReason}
        />
      </Field>

      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Cancelling
          </>
        ) : (
          "Cancel this session"
        )}
      </Button>
    </form>
  );
}
