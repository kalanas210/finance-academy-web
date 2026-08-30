"use client";

import { useActionState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";

import { Field, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { savePayoutDetailsAction } from "@/lib/payout-actions";
import type { TeacherPayoutDetails } from "@/lib/payouts";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * Where we send a teacher's money.
 *
 * One form, not one per currency: `teacher_profiles` carries a single set of
 * bank details, and `hasPayoutDetails` in `src/lib/payouts.ts` asks a
 * different question of the same six fields depending on the currency a
 * particular batch is paying out in (LKR wants a branch and a SWIFT/BIC on top
 * of the basics every currency needs; everything else does not). So this form
 * collects all six always, and the eligibility explanation underneath is what
 * tells a teacher whether what they have typed is enough for the currency they
 * actually earn in, without duplicating that rule here.
 */

const EMPTY: ActionState = {};

export function PayoutDetailsForm({ details }: { details: TeacherPayoutDetails | null }) {
  const [state, formAction, pending] = useActionState(savePayoutDetailsAction, EMPTY);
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

      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          label="Account holder name"
          htmlFor="payoutAccountName"
          hint="The name on the account, exactly as the bank has it."
          error={errors.payoutAccountName}
        >
          <TextInput
            id="payoutAccountName"
            name="payoutAccountName"
            defaultValue={details?.payoutAccountName ?? ""}
            maxLength={120}
            error={errors.payoutAccountName}
          />
        </Field>

        <Field
          label="Bank name"
          htmlFor="payoutBankName"
          error={errors.payoutBankName}
        >
          <TextInput
            id="payoutBankName"
            name="payoutBankName"
            defaultValue={details?.payoutBankName ?? ""}
            maxLength={120}
            error={errors.payoutBankName}
          />
        </Field>

        <Field
          label="Account number"
          htmlFor="payoutAccountNumber"
          error={errors.payoutAccountNumber}
        >
          <TextInput
            id="payoutAccountNumber"
            name="payoutAccountNumber"
            defaultValue={details?.payoutAccountNumber ?? ""}
            maxLength={60}
            error={errors.payoutAccountNumber}
          />
        </Field>

        <Field
          label="Branch"
          htmlFor="payoutBranch"
          hint="Needed for a Sri Lankan rupee payout. Leave blank otherwise."
          error={errors.payoutBranch}
        >
          <TextInput
            id="payoutBranch"
            name="payoutBranch"
            defaultValue={details?.payoutBranch ?? ""}
            maxLength={120}
            error={errors.payoutBranch}
          />
        </Field>

        <Field
          label="SWIFT / BIC code"
          htmlFor="payoutSwiftBic"
          hint="Needed for a Sri Lankan rupee payout, sent as a Wise Business transfer."
          error={errors.payoutSwiftBic}
        >
          <TextInput
            id="payoutSwiftBic"
            name="payoutSwiftBic"
            defaultValue={details?.payoutSwiftBic ?? ""}
            maxLength={20}
            placeholder="e.g. ABCDLKLX"
            error={errors.payoutSwiftBic}
          />
        </Field>

        <Field
          label="Payout contact email"
          htmlFor="payoutEmail"
          hint="Optional. Used only for the payout file itself; defaults to your account email."
          error={errors.payoutEmail}
        >
          <TextInput
            id="payoutEmail"
            name="payoutEmail"
            type="email"
            defaultValue={details?.payoutEmail ?? ""}
            maxLength={200}
            error={errors.payoutEmail}
          />
        </Field>
      </div>

      <div>
        <Button type="submit" size="md" disabled={pending}>
          {pending ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Saving
            </>
          ) : (
            "Save payout details"
          )}
        </Button>
        {details?.payoutDetailsUpdatedAt ? (
          <p className="mt-3 text-[0.8rem] text-ink-400">
            Last updated {formatDate(details.payoutDetailsUpdatedAt)}.
          </p>
        ) : null}
      </div>
    </form>
  );
}

function formatDate(value: Date) {
  return new Intl.DateTimeFormat("en-NZ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(value);
}
