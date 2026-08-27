"use client";

import { useActionState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";
import { Field, TextArea } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { decideApplicationAction } from "@/lib/teacher-actions";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * The one place an application changes hands.
 *
 * Two notes, kept apart on purpose. The applicant reads the first one and
 * acts on it, so it is written to them. The second is the reviewers' own
 * record and never leaves the admin panel, and the labels say so plainly
 * rather than relying on the reviewer remembering which is which.
 */

const EMPTY: ActionState = {};

const DECISIONS = [
  {
    value: "under_review",
    label: "Start reviewing",
    copy: "Tells the applicant we have picked it up and are checking their documents.",
  },
  {
    value: "needs_info",
    label: "Ask for more",
    copy: "Reopens the form so they can fix or add something. Your note is required.",
  },
  {
    value: "approved",
    label: "Approve",
    copy: "Verifies the teacher and publishes their profile.",
  },
  {
    value: "rejected",
    label: "Do not approve",
    copy: "Closes the application. Your note is required.",
  },
];

export function DecisionForm({
  profileId,
  adminNote,
}: {
  profileId: string;
  /** The private note already on file, so editing it does not wipe it. */
  adminNote?: string | null;
}) {
  const [state, formAction, pending] = useActionState(decideApplicationAction, EMPTY);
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

      {/* Re-checked against the database on the server. This only says which
          application the reviewer was looking at. */}
      <input type="hidden" name="profileId" value={profileId} />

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
              <span className="block text-[0.9rem] font-semibold text-ink-900">
                {decision.label}
              </span>
              <span className="mt-1 block text-[0.8rem] leading-relaxed text-ink-500">
                {decision.copy}
              </span>
            </span>
          </label>
        ))}
      </fieldset>

      <Field
        label="Note to the applicant"
        htmlFor="note"
        error={errors.note}
        hint="The teacher reads this on their own application page."
      >
        <TextArea id="note" name="note" rows={4} error={errors.note} />
      </Field>

      <Field
        label="Private note"
        htmlFor="adminNote"
        hint="Only admins see this. It is never shown to the applicant."
      >
        <TextArea id="adminNote" name="adminNote" rows={3} defaultValue={adminNote ?? ""} />
      </Field>

      <p className="text-[0.8rem] leading-relaxed text-ink-500">
        Approving publishes the profile immediately, so students can find and book this teacher.
      </p>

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
