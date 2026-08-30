"use client";

import { useActionState, useMemo, useState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";

import { Field, Select, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice, Panel } from "@/components/ui/panel";
import { timezoneLabel } from "@/lib/booking/timezones";
import { sendOfferAction } from "@/lib/chat/offer-actions";
import { formatCurrency } from "@/lib/money";
import type { Currency } from "@/lib/regions";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * The teacher's structured offer, composed inside the thread.
 *
 * ── Which clock the teacher types in ─────────────────────────────────────────
 *
 * The student's, and the caption says so. A plan is a list of concrete
 * appointments, and the person who has to be free at each one is the student,
 * so the times are written and read in the zone their bookings already use.
 * The teacher sees the same instants on their own clock the moment the plan is
 * sent, on the card, exactly as they see a booking today.
 *
 * A `datetime-local` input produces a wall clock and no zone at all, which is
 * why the zone travels as a separate hidden field and the conversion to
 * instants happens on the server. That keeps the one direction of `date-fns-tz`
 * this codebase uses in the one place it is already used from.
 *
 * ── What this component does not decide ──────────────────────────────────────
 *
 * Not the price, which is checked against int4 and re-split on the server; not
 * whether a time is on the teacher's calendar, which is re-derived from the
 * same slot engine the student's booking calendar came from; and not whether
 * the caller owns this conversation, which is re-read from the database. The
 * "about X each" line below is a hint drawn on the browser's own arithmetic and
 * is never what anybody is charged.
 */

const EMPTY: ActionState = {};

/** What the teacher may choose, in days. `MAX_OFFER_EXPIRY_DAYS` is the ceiling. */
const EXPIRY_CHOICES = [3, 7, 14, 30];

export type OfferComposerProps = {
  conversationId: string;
  teacherTimezone: string;
  /** The student's zone, so proposed times are shown as the student will read them. */
  studentTimezone: string;
  currency: Currency;
  gigs: { id: string; title: string; durationMinutes: number }[];
  /** Prefilled from the custom request, when there is one. */
  prefill?: { sessionsCount?: number; durationMinutes?: number; subject?: string };
};

export function OfferComposer({
  conversationId,
  teacherTimezone,
  studentTimezone,
  currency,
  gigs,
  prefill,
}: OfferComposerProps) {
  const [state, formAction, pending] = useActionState(sendOfferAction, EMPTY);
  const errors = state.fieldErrors ?? {};

  const [gigId, setGigId] = useState(gigs[0]?.id ?? "");
  const [sessionsCount, setSessionsCount] = useState(
    Math.max(1, Math.min(prefill?.sessionsCount ?? 1, 12)),
  );
  const [durationMinutes, setDurationMinutes] = useState(
    prefill?.durationMinutes ?? gigs[0]?.durationMinutes ?? 60,
  );
  const [total, setTotal] = useState("");
  const [times, setTimes] = useState<string[]>([]);

  const perSessionHint = useMemo(() => {
    const parsed = Number.parseFloat(total.replace(/,/g, ""));
    if (!Number.isFinite(parsed) || parsed <= 0 || sessionsCount < 1) return null;
    /* A rough figure for the teacher's own sense of the price. The exact split
       is done on the server so the parts add back to the total to the cent. */
    return formatCurrency(parsed / sessionsCount, currency);
  }, [total, sessionsCount, currency]);

  if (gigs.length === 0) {
    return (
      <Panel title="Send a custom plan">
        <Notice tone="info" icon={CircleAlert} title="Publish a lesson first">
          <p>
            A custom plan is a number of sessions of one of your lessons, so there has to be a
            published one to build it from. Add a one to one lesson on your lessons page and this
            form will be ready.
          </p>
        </Notice>
      </Panel>
    );
  }

  const zoneNote =
    studentTimezone === teacherTimezone
      ? `Times are in ${timezoneLabel(studentTimezone)}, which is your clock and your student's.`
      : `Times are written in ${timezoneLabel(studentTimezone)}, which is your student's clock. You teach in ${timezoneLabel(teacherTimezone)}, and the plan shows both once it is sent.`;

  return (
    <Panel title="Send a custom plan">
      <form action={formAction} className="grid gap-5">
        {/* Both appear only after a submit, so both are announced. */}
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

        <input type="hidden" name="conversationId" value={conversationId} />
        {/* The zone the wall clocks below are written in. The server turns each
            one into an instant with this, never with its own clock. */}
        <input type="hidden" name="timezone" value={studentTimezone} />

        <Field
          label="Which lesson is this plan for"
          htmlFor="offer-gig"
          error={errors.gigId}
          required
          hint={
            prefill?.subject
              ? `They asked about ${prefill.subject}.`
              : "Every session is one of your published one to one lessons."
          }
        >
          <Select
            id="offer-gig"
            name="gigId"
            required
            error={errors.gigId}
            value={gigId}
            onChange={(event) => {
              const next = event.target.value;
              setGigId(next);
              const gig = gigs.find((row) => row.id === next);
              if (gig) setDurationMinutes(gig.durationMinutes);
            }}
          >
            {gigs.map((gig) => (
              <option key={gig.id} value={gig.id}>
                {gig.title} ({gig.durationMinutes} minutes)
              </option>
            ))}
          </Select>
        </Field>

        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label="How many sessions"
            htmlFor="offer-sessions"
            error={errors.sessionsCount}
            required
            hint="Up to twelve in one plan."
          >
            <TextInput
              id="offer-sessions"
              name="sessionsCount"
              type="number"
              inputMode="numeric"
              min={1}
              max={12}
              required
              error={errors.sessionsCount}
              value={sessionsCount}
              onChange={(event) => {
                const next = Number.parseInt(event.target.value, 10);
                setSessionsCount(Number.isFinite(next) ? Math.max(1, Math.min(next, 12)) : 1);
              }}
            />
          </Field>

          <Field
            label="Minutes per session"
            htmlFor="offer-duration"
            error={errors.durationMinutes}
            required
            hint="Defaults to the lesson's own length. Change it if this plan is different."
          >
            <TextInput
              id="offer-duration"
              name="durationMinutes"
              type="number"
              inputMode="numeric"
              min={15}
              max={480}
              step={5}
              required
              error={errors.durationMinutes}
              value={durationMinutes}
              onChange={(event) => {
                const next = Number.parseInt(event.target.value, 10);
                setDurationMinutes(Number.isFinite(next) ? next : 60);
              }}
            />
          </Field>
        </div>

        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label={`Total for the whole plan, in ${currency}`}
            htmlFor="offer-total"
            error={errors.total}
            required
            hint={
              perSessionHint
                ? `About ${perSessionHint} a session.`
                : "One figure for every session together."
            }
          >
            <TextInput
              id="offer-total"
              name="total"
              inputMode="decimal"
              required
              error={errors.total}
              value={total}
              onChange={(event) => setTotal(event.target.value)}
              placeholder={formatCurrency(0, currency).replace(/0$/, "")}
            />
          </Field>

          <Field
            label="Open for"
            htmlFor="offer-expiry"
            hint="After this the plan expires on its own and your student can no longer accept it."
          >
            <Select id="offer-expiry" name="expiryDays" defaultValue="7">
              {EXPIRY_CHOICES.map((days) => (
                <option key={days} value={days}>
                  {days} days
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <div>
          <p className="text-[0.8rem] font-semibold text-ink-700">
            When each session runs <span className="text-brand-500">*</span>
          </p>
          <p className="mt-1.5 text-[0.78rem] leading-relaxed text-ink-400">{zoneNote}</p>

          {errors.proposedTimes ? (
            <p className="mt-1.5 text-[0.78rem] font-medium text-red-600">{errors.proposedTimes}</p>
          ) : null}

          <div className="mt-3 grid gap-3">
            {Array.from({ length: sessionsCount }, (_, index) => (
              <Field key={index} label={`Session ${index + 1}`} htmlFor={`offer-time-${index}`}>
                <TextInput
                  id={`offer-time-${index}`}
                  name="times"
                  type="datetime-local"
                  required
                  value={times[index] ?? ""}
                  onChange={(event) => {
                    const next = [...times];
                    next[index] = event.target.value;
                    setTimes(next);
                  }}
                />
              </Field>
            ))}
          </div>

          <p className="mt-3 text-[0.78rem] leading-relaxed text-ink-400">
            Every time is checked against your availability before the plan goes out, so a time you
            no longer offer is refused here rather than surprising your student later.
          </p>
        </div>

        <Button type="submit" size="md" disabled={pending} className="w-full">
          {pending ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Sending
            </>
          ) : (
            "Send this plan"
          )}
        </Button>
      </form>
    </Panel>
  );
}
