"use client";

import { useActionState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";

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
 */

const EMPTY: ActionState = {};

export function ScheduleSessionForm({
  orderId,
  reference,
  teachers,
  selectedTeacherProfileId,
  hours,
  maxHours,
  days,
}: {
  orderId: string;
  reference: string;
  teachers: { teacherProfileId: string; displayName: string; slug: string }[];
  selectedTeacherProfileId: string | null;
  hours: number;
  maxHours: number;
  days: CalendarDay[];
}) {
  const [state, formAction, pending] = useActionState(scheduleOrderSessionAction, EMPTY);
  const errors = state.fieldErrors ?? {};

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

      <form method="get" className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_140px_auto] sm:items-end">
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

        <Field
          label="Hours"
          htmlFor="hours-filter"
          hint={`Up to ${maxHours} left`}
        >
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

        <Button type="submit" variant="outline" size="md">
          Show availability
        </Button>
      </form>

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

          <Button type="submit" size="md" disabled={pending} className="w-full">
            {pending ? (
              <>
                <Loader2 className="size-4 animate-spin" /> Scheduling
              </>
            ) : (
              `Schedule this ${hours} hour session`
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
