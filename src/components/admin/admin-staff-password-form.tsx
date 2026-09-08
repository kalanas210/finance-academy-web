"use client";

import { useActionState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";

import { Field, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { changeOwnPasswordAction, type StaffActionState } from "@/lib/admin-staff-actions";

/**
 * The signed-in administrator's own password, and only their own.
 *
 * The current password is asked for because a session left open on an unlocked
 * desk is the realistic way a panel account gets used by somebody else, and
 * without it that borrowed session could lock the real owner out of their own
 * account in two clicks.
 *
 * Every field here is deliberately uncontrolled, which is the opposite of the
 * rule `AdminStaffAddForm` follows and of the reasoning in
 * src/components/booking/fields.tsx. React's `form.reset()` on a settled action
 * clears these, and for passwords that is the behaviour we want: a refusal
 * leaves nothing typed in a field somebody can walk past and read, and the
 * fields a rejected attempt clears are three the browser's password manager can
 * refill anyway.
 */

const EMPTY: StaffActionState = {};

export function AdminStaffPasswordForm() {
  const [state, formAction, pending] = useActionState(changeOwnPasswordAction, EMPTY);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="grid gap-4">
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

      <Field
        label="Current password"
        htmlFor="staff-current"
        error={errors.currentPassword}
        required
      >
        <TextInput
          id="staff-current"
          name="currentPassword"
          type="password"
          required
          autoComplete="current-password"
          error={errors.currentPassword}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field
          label="New password"
          htmlFor="staff-new"
          error={errors.newPassword}
          hint="At least 12 characters."
          required
        >
          <TextInput
            id="staff-new"
            name="newPassword"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            error={errors.newPassword}
          />
        </Field>

        <Field
          label="New password again"
          htmlFor="staff-confirm"
          error={errors.confirmPassword}
          required
        >
          <TextInput
            id="staff-confirm"
            name="confirmPassword"
            type="password"
            required
            minLength={12}
            autoComplete="new-password"
            error={errors.confirmPassword}
          />
        </Field>
      </div>

      <Button type="submit" size="sm" disabled={pending} className="justify-self-start">
        {pending ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Changing
          </>
        ) : (
          "Change my password"
        )}
      </Button>
    </form>
  );
}
