"use client";

import { useActionState, useState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";

import { TextArea } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { reactivateUserAction, suspendUserAction } from "@/lib/user-actions";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * The one control on the account list that changes anything.
 *
 * A suspended row gets a one-click reactivate; every other row gets a
 * "Suspend" button that reveals a reason field before it will submit
 * anything, the same shape `ReportDecisionForm` uses for a decision that
 * matters: `useActionState`, a `Notice` for the result, a disabled button
 * while pending. The reason is required by the server action, not just by
 * this component, so a crafted request cannot skip it.
 */

const EMPTY: ActionState = {};

export function SuspendControl({
  userId,
  suspended,
}: {
  userId: string;
  suspended: boolean;
}) {
  const [suspendState, suspendAction, suspendPending] = useActionState(suspendUserAction, EMPTY);
  const [reactivateState, reactivateAction, reactivatePending] = useActionState(
    reactivateUserAction,
    EMPTY,
  );
  const [open, setOpen] = useState(false);

  if (suspended) {
    return (
      <form action={reactivateAction} className="grid gap-2">
        {reactivateState.error ? (
          <Notice tone="warn" icon={CircleAlert} role="alert">
            {reactivateState.error}
          </Notice>
        ) : null}
        {reactivateState.ok ? (
          <Notice tone="ok" icon={CircleCheck} role="status">
            {reactivateState.ok}
          </Notice>
        ) : null}
        <input type="hidden" name="userId" value={userId} />
        <Button type="submit" variant="outline" size="sm" disabled={reactivatePending}>
          {reactivatePending ? <Loader2 className="size-4 animate-spin" /> : null}
          Reactivate
        </Button>
      </form>
    );
  }

  if (!open) {
    return (
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
        Suspend
      </Button>
    );
  }

  return (
    <form action={suspendAction} className="grid gap-3 rounded-xl border border-line bg-canvas p-4">
      {suspendState.error ? (
        <Notice tone="warn" icon={CircleAlert} role="alert">
          {suspendState.error}
        </Notice>
      ) : null}
      <input type="hidden" name="userId" value={userId} />
      <label className="grid gap-1.5" htmlFor={`reason-${userId}`}>
        <span className="text-[0.8rem] font-semibold text-ink-700">Reason for suspending</span>
        <TextArea
          id={`reason-${userId}`}
          name="reason"
          rows={2}
          error={suspendState.fieldErrors?.reason}
        />
        {suspendState.fieldErrors?.reason ? (
          <span className="text-[0.8rem] text-accent-600">{suspendState.fieldErrors.reason}</span>
        ) : null}
      </label>
      <div className="flex gap-2">
        <Button type="submit" variant="outline" size="sm" disabled={suspendPending}>
          {suspendPending ? <Loader2 className="size-4 animate-spin" /> : null}
          Confirm suspend
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
