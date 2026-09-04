"use client";

import { useActionState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";

import { Field, TextArea } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { decideSlipAction, type ActionState } from "@/lib/bank-transfer-actions";

/**
 * The one control that decides a bank-transfer slip.
 *
 * `DecisionForm` (`src/components/admin/decision-form.tsx`) with a different
 * list, on the same reasoning `ReportDecisionForm` already followed: an
 * admin who has just come from an application or a report should not have
 * to relearn the shape of a decision. Same radio cards, same
 * `useActionState`, same spinner.
 */

const EMPTY: ActionState = {};

const DECISIONS = [
  {
    value: "approved",
    label: "Approve",
    copy: "Marks the order as paid. It behaves exactly like a Stripe-paid order from this point on.",
  },
  {
    value: "rejected",
    label: "Reject",
    copy: "The student is asked to upload a new slip against this same order. Your note is required.",
  },
];

export function SlipDecisionForm({ orderId }: { orderId: string }) {
  const [state, formAction, pending] = useActionState(decideSlipAction, EMPTY);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="grid gap-5">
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
          order the admin was looking at. */}
      <input type="hidden" name="orderId" value={orderId} />

      <fieldset className="grid gap-2.5">
        <legend className="mb-2.5 text-[0.8rem] font-semibold text-ink-700">Decision</legend>
        {DECISIONS.map((decision) => (
          <label
            key={decision.value}
            className="flex cursor-pointer gap-3 rounded-xl border border-line bg-canvas p-3.5 transition-colors has-[:checked]:border-brand-400 has-[:checked]:bg-brand-50"
          >
            <input
              type="radio"
              name="decision"
              value={decision.value}
              required
              className="mt-0.5 size-4 shrink-0 accent-brand-600"
            />
            <span>
              <span className="block text-[0.9rem] font-semibold text-ink-900">{decision.label}</span>
              <span className="mt-1 block text-[0.8rem] leading-relaxed text-ink-500">
                {decision.copy}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      <Field
        label="Note"
        htmlFor="reviewNotes"
        error={errors.reviewNotes}
        hint="Required when rejecting. The student reads this on their order page."
      >
        <TextArea id="reviewNotes" name="reviewNotes" rows={4} error={errors.reviewNotes} />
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
