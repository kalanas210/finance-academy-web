"use client";

import { useActionState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import { Field, TextArea, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { saveCourseAction, type ActionState } from "@/lib/subjects-actions";
import type { Currency } from "@/lib/regions";

/**
 * One course: create or edit its name, description, four prices and active
 * flag. Always scoped to a category, which is passed in and posted as a
 * hidden field rather than picked from a dropdown, because this form only
 * ever renders inside the category it belongs to.
 */

const EMPTY: ActionState = {};

const CURRENCIES: Currency[] = ["LKR", "NZD", "AUD", "USD"];

export type CourseFormCourse = {
  id: string;
  name: string;
  description: string | null;
  priceLkr: number;
  priceNzd: number;
  priceAud: number;
  priceUsd: number;
  isActive: boolean;
};

function priceFor(course: CourseFormCourse | undefined, currency: Currency): number {
  if (!course) return 0;
  return { LKR: course.priceLkr, NZD: course.priceNzd, AUD: course.priceAud, USD: course.priceUsd }[
    currency
  ];
}

export function CourseForm({
  categoryId,
  course,
  submitLabel,
}: {
  categoryId: string;
  course?: CourseFormCourse;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(saveCourseAction, EMPTY);
  const errors = state.fieldErrors ?? {};
  const idBase = course?.id ?? `new-${categoryId}`;

  return (
    <form action={formAction} className="grid gap-4">
      <input type="hidden" name="courseId" value={course?.id ?? ""} />
      <input type="hidden" name="categoryId" value={categoryId} />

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

      <Field label="Name" htmlFor={`${idBase}-name`} error={errors.name} required>
        <TextInput
          id={`${idBase}-name`}
          name="name"
          defaultValue={course?.name}
          error={errors.name}
          maxLength={140}
        />
      </Field>

      <Field label="Description" htmlFor={`${idBase}-desc`} hint="Optional, shown to nobody but you yet.">
        <TextArea
          id={`${idBase}-desc`}
          name="description"
          rows={3}
          defaultValue={course?.description ?? ""}
          maxLength={4000}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        {CURRENCIES.map((currency) => (
          <Field
            key={currency}
            label={`Price (${currency})`}
            htmlFor={`${idBase}-price-${currency}`}
            error={errors[`price_${currency}`]}
            required
          >
            <TextInput
              id={`${idBase}-price-${currency}`}
              name={`price_${currency}`}
              type="number"
              min="0"
              step="0.01"
              inputMode="decimal"
              defaultValue={priceFor(course, currency)}
              error={errors[`price_${currency}`]}
            />
          </Field>
        ))}
      </div>

      <label className="flex items-center gap-2 text-[0.9rem] font-medium text-ink-700">
        <input
          type="checkbox"
          name="isActive"
          defaultChecked={course?.isActive ?? true}
          className="size-4 rounded border-line-strong"
        />
        Active
      </label>

      <Button type="submit" size="sm" disabled={pending} className="justify-self-start">
        {pending ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Saving
          </>
        ) : (
          submitLabel
        )}
      </Button>
    </form>
  );
}
