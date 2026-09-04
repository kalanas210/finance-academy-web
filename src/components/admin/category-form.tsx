"use client";

import { useActionState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import { Field, Select, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { saveCategoryAction, type ActionState } from "@/lib/subjects-actions";

/**
 * One category: create, rename, reorder, deactivate, or move under a
 * different parent. All five are the same save action, per the S8 contract
 * ("one save action per entity covers all of it"), so this is the only
 * category form in the screen: an empty `category` prop renders the "add a
 * category" shape and a filled one renders the "edit this category" shape.
 */

const EMPTY: ActionState = {};

export type CategoryFormCategory = {
  id: string;
  parentId: string | null;
  name: string;
  sortOrder: number;
  isActive: boolean;
};

export function CategoryForm({
  category,
  parentOptions,
  defaultParentId = null,
  submitLabel,
}: {
  category?: CategoryFormCategory;
  /** Every OTHER category, breadcrumb-labelled, for the parent dropdown. */
  parentOptions: { id: string; path: string }[];
  /** Preselects the dropdown when this form was opened as "add a child category here". */
  defaultParentId?: string | null;
  submitLabel: string;
}) {
  const [state, formAction, pending] = useActionState(saveCategoryAction, EMPTY);
  const errors = state.fieldErrors ?? {};
  const idBase = category?.id ?? `new-${defaultParentId ?? "root"}`;

  return (
    <form action={formAction} className="grid gap-4">
      <input type="hidden" name="categoryId" value={category?.id ?? ""} />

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
          defaultValue={category?.name}
          error={errors.name}
          maxLength={140}
        />
      </Field>

      <Field
        label="Parent category"
        htmlFor={`${idBase}-parent`}
        error={errors.parentId}
        hint="Leave as top level for none."
      >
        <Select
          id={`${idBase}-parent`}
          name="parentId"
          defaultValue={category?.parentId ?? defaultParentId ?? ""}
          error={errors.parentId}
        >
          <option value="">Top level</option>
          {parentOptions.map((option) => (
            <option key={option.id} value={option.id}>
              {option.path}
            </option>
          ))}
        </Select>
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="Sort order"
          htmlFor={`${idBase}-sort`}
          hint="Lower numbers show first among their siblings."
        >
          <TextInput
            id={`${idBase}-sort`}
            name="sortOrder"
            type="number"
            step="1"
            defaultValue={category?.sortOrder ?? 0}
          />
        </Field>

        <label className="flex items-center gap-2 self-end pb-3 text-[0.9rem] font-medium text-ink-700">
          <input
            type="checkbox"
            name="isActive"
            defaultChecked={category?.isActive ?? true}
            className="size-4 rounded border-line-strong"
          />
          Active
        </label>
      </div>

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
