"use client";

import { useActionState, useState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { setAdminStatusAction, type StaffActionState } from "@/lib/admin-staff-actions";

/**
 * The one control on each administrator's row.
 *
 * Re-enabling is a single click: it gives back access somebody already had.
 * Disabling reveals a confirm step first, the same shape `SuspendControl` uses,
 * because it ends every session that account is holding right now and the
 * person on the other end finds out by being thrown out of a page mid-sentence.
 *
 * There is no delete, here or anywhere on this screen. Nine foreign keys point
 * at `admin_users` and they exist to answer "who did this"; removing the row
 * takes every one of those answers with it.
 */

const EMPTY: StaffActionState = {};

export function AdminStaffStatusControl({
  adminId,
  name,
  disabled,
}: {
  adminId: string;
  /** Named in the confirm step, so nobody disables the wrong row. */
  name: string;
  disabled: boolean;
}) {
  const [state, formAction, pending] = useActionState(setAdminStatusAction, EMPTY);
  const [confirming, setConfirming] = useState(false);

  const notices = (
    <>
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
    </>
  );

  if (disabled) {
    return (
      <form action={formAction} className="grid gap-3">
        {notices}
        <input type="hidden" name="adminId" value={adminId} />
        <input type="hidden" name="decision" value="enable" />
        <Button type="submit" variant="outline" size="sm" disabled={pending}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : null}
          Re-enable
        </Button>
      </form>
    );
  }

  if (!confirming) {
    return (
      <div className="grid gap-3">
        {notices}
        <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
          Disable
        </Button>
      </div>
    );
  }

  return (
    <form
      action={formAction}
      className="grid gap-3 rounded-xl border border-line bg-canvas p-4 sm:max-w-[22rem]"
    >
      {notices}
      <input type="hidden" name="adminId" value={adminId} />
      <input type="hidden" name="decision" value="disable" />
      <p className="text-[0.85rem] leading-relaxed text-ink-700">
        {name} will be signed out immediately and refused at the sign-in page. Everything they have
        already done stays on the record.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="outline" size="sm" disabled={pending}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : null}
          Confirm disable
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => setConfirming(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
