"use client";

import { useActionState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import { Field, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice, Pill } from "@/components/ui/panel";
import { saveGuardrailsAction } from "@/lib/teacher-actions";
import type { ActionState } from "@/lib/teacher-actions";
import type { Currency } from "@/lib/regions";

/**
 * The floor and ceiling a teacher's price has to sit between.
 *
 * Four independent pairs, one per currency, and nothing here converts between
 * them. A price that reads as reasonable in rupees says nothing about the same
 * gig in dollars, which is exactly why each currency carries its own limits.
 */

const EMPTY: ActionState = {};

const CURRENCY_LABELS: Record<Currency, string> = {
  LKR: "Sri Lankan rupee",
  NZD: "New Zealand dollar",
  AUD: "Australian dollar",
  USD: "United States dollar",
};

export type GuardrailRow = { currency: Currency; minPrice: number; maxPrice: number };

export function GuardrailForm({ rows }: { rows: GuardrailRow[] }) {
  const [state, formAction, pending] = useActionState(saveGuardrailsAction, EMPTY);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="grid gap-5">
      {state.error ? (
        <Notice tone="warn" icon={CircleAlert}>
          {state.error}
        </Notice>
      ) : null}
      {state.ok ? (
        <Notice tone="ok" icon={CircleCheck}>
          {state.ok}
        </Notice>
      ) : null}

      {rows.map((row) => {
        const error = errors[row.currency];

        return (
          <fieldset
            key={row.currency}
            className="rounded-xl border border-line bg-canvas p-4 sm:p-5"
          >
            <legend className="sr-only">{CURRENCY_LABELS[row.currency]} limits</legend>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-[0.9375rem] font-semibold text-ink-900">
                {CURRENCY_LABELS[row.currency]}
              </p>
              <Pill tone={error ? "warn" : "neutral"}>{row.currency}</Pill>
            </div>

            <div className="mt-4 grid gap-4 sm:grid-cols-2">
              <Field
                label="Lowest a teacher may charge"
                htmlFor={`min-${row.currency}`}
                error={error}
              >
                <TextInput
                  id={`min-${row.currency}`}
                  name={`min_${row.currency}`}
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  defaultValue={row.minPrice}
                  error={error}
                />
              </Field>

              <Field
                label="Highest a teacher may charge"
                htmlFor={`max-${row.currency}`}
                error={error}
              >
                <TextInput
                  id={`max-${row.currency}`}
                  name={`max_${row.currency}`}
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  defaultValue={row.maxPrice}
                  error={error}
                />
              </Field>
            </div>
          </fieldset>
        );
      })}

      <Button type="submit" size="md" disabled={pending} className="w-full sm:w-auto sm:justify-self-start">
        {pending ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Saving
          </>
        ) : (
          "Save limits"
        )}
      </Button>
    </form>
  );
}
