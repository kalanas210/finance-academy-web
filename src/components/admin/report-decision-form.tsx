"use client";

import { useActionState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";

import { Field, TextArea } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { transitionReportAction } from "@/lib/report-actions";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * The one control that moves a report along.
 *
 * `DecisionForm` with a different list, on purpose: an admin who has just come
 * from an application review should not have to relearn the shape of a
 * decision. Same radio cards, same `useActionState`, same spinner.
 *
 * The choices arrive as a prop rather than being listed here, because which
 * states may follow which is the state machine's business and it lives in
 * `src/lib/reports.ts`, which is server-only. The page resolves the allowed
 * next states from `REPORT_TRANSITIONS` and hands them over already worded. A
 * copy of the transition table in a client bundle would be a second answer to
 * "can this be reopened", and the whole point of the terminal states is that
 * there is only one.
 *
 * The server re-checks every one of them against the state actually on the row,
 * so an empty `options` list closes the form rather than being the thing that
 * enforces it.
 */

export type ReportDecisionOption = {
  value: string;
  label: string;
  copy: string;
  /** True when this choice sends the author an email. Said on the card. */
  emails?: boolean;
};

const EMPTY: ActionState = {};

export function ReportDecisionForm({
  reportId,
  options,
  /** Whether a written outcome is required for the choices on offer. */
  outcomeHint,
}: {
  reportId: string;
  options: ReportDecisionOption[];
  outcomeHint?: string;
}) {
  const [state, formAction, pending] = useActionState(transitionReportAction, EMPTY);

  if (options.length === 0) {
    return (
      <p className="text-[0.9rem] leading-relaxed text-ink-500">
        This report is closed. A safeguarding record that can be walked backwards is not a record,
        so there is no way to reopen it. If something new has come to light, file a fresh report
        and note this one in it.
      </p>
    );
  }

  return (
    <form action={formAction} className="grid gap-5">
      {/* Announced. The refusal that matters most here is "somebody else decided
          this a moment ago", which an admin has to notice rather than repeat. */}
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

      {/* Re-checked against the database on the server. This only says which
          report the admin was looking at. */}
      <input type="hidden" name="reportId" value={reportId} />

      <fieldset className="grid gap-2.5">
        <legend className="mb-2.5 text-[0.8rem] font-semibold text-ink-700">What happens next</legend>
        {options.map((option) => (
          <label
            key={option.value}
            className="flex cursor-pointer gap-3 rounded-xl border border-line bg-canvas p-3.5 transition-colors has-[:checked]:border-brand-400 has-[:checked]:bg-brand-50"
          >
            <input
              type="radio"
              name="to"
              value={option.value}
              required
              className="mt-0.5 size-4 shrink-0 accent-brand-600"
            />
            <span>
              <span className="block text-[0.9rem] font-semibold text-ink-900">{option.label}</span>
              <span className="mt-1 block text-[0.8rem] leading-relaxed text-ink-500">
                {option.copy}
              </span>
              {option.emails ? (
                <span className="mt-1.5 block text-[0.78rem] font-semibold text-accent-600">
                  This sends them an email.
                </span>
              ) : null}
            </span>
          </label>
        ))}
      </fieldset>

      <Field
        label="What you decided, and why"
        htmlFor="outcome"
        hint={
          outcomeHint ??
          "Required for a decision that closes the report. Only admins ever read it, and it stays on the record for good."
        }
      >
        <TextArea id="outcome" name="outcome" rows={4} />
      </Field>

      <Button type="submit" size="md" disabled={pending} className="w-full">
        {pending ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Saving
          </>
        ) : (
          "Save decision"
        )}
      </Button>
    </form>
  );
}
