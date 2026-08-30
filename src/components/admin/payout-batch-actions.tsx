"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { cancelPayoutBatchAction, markPayoutBatchPaidAction } from "@/lib/payout-actions";
import type { PayoutBatch } from "@/lib/db/schema";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * Closing out one batch: marking it paid, or cancelling it.
 *
 * A client component for the same reason `recording-controls.tsx` is one: a
 * two-step confirm on the button that cannot be undone, and a pending state
 * while the server action runs. The decision itself is entirely server-side;
 * `markPayoutBatchPaid` and `cancelPayoutBatch` in `src/lib/payouts.ts` both
 * re-read the batch's own status before touching it, so nothing here is load
 * bearing beyond what the admin sees.
 *
 * Marking paid is the one that gets the confirm step. The money has, by
 * definition, already left the building by the time an admin presses this
 * (the CSV was exported and the transfer made outside this codebase); this
 * button is only the record of it, but a wrong click here would tell a
 * teacher's own earnings page that they have been paid when they have not.
 */

const EMPTY: ActionState = {};

export function PayoutBatchActions({
  batchId,
  status,
}: {
  batchId: string;
  status: PayoutBatch["status"];
}) {
  const [paidState, paidAction, paidPending] = useActionState(markPayoutBatchPaidAction, EMPTY);
  const [cancelState, cancelAction, cancelPending] = useActionState(cancelPayoutBatchAction, EMPTY);

  const [armed, setArmed] = useState(false);
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (armed) confirmRef.current?.focus();
  }, [armed]);

  if (status === "paid") {
    return (
      <Notice tone="ok" icon={CircleCheck}>
        This batch is marked paid. It shows as paid on every teacher&apos;s own earnings page.
      </Notice>
    );
  }

  if (status === "cancelled") {
    return (
      <Notice tone="info">
        This batch was cancelled. Its rows went back into the pool and may already be part of a
        later batch.
      </Notice>
    );
  }

  return (
    <div className="grid gap-6">
      <form action={paidAction} className="grid gap-3">
        {paidState.error ? (
          <Notice tone="warn" icon={CircleAlert} role="alert">
            {paidState.error}
          </Notice>
        ) : null}
        {paidState.ok ? (
          <Notice tone="ok" icon={CircleCheck} role="status">
            {paidState.ok}
          </Notice>
        ) : null}

        <input type="hidden" name="batchId" value={batchId} />

        {armed ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button ref={confirmRef} type="submit" disabled={paidPending}>
              {paidPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" /> Marking paid
                </>
              ) : (
                "Yes, this has been paid"
              )}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setArmed(false)}>
              Not yet
            </Button>
          </div>
        ) : (
          <Button type="button" variant="outline" onClick={() => setArmed(true)}>
            Mark this batch paid
          </Button>
        )}
        <p className="text-[0.8rem] leading-relaxed text-ink-500">
          Only do this once the transfer has actually gone out, from the CSV you exported. This
          does not send any money; it records that it was sent.
        </p>
      </form>

      <form action={cancelAction} className="grid gap-3 border-t border-line pt-6">
        {cancelState.error ? (
          <Notice tone="warn" icon={CircleAlert} role="alert">
            {cancelState.error}
          </Notice>
        ) : null}
        {cancelState.ok ? (
          <Notice tone="ok" icon={CircleCheck} role="status">
            {cancelState.ok}
          </Notice>
        ) : null}

        <input type="hidden" name="batchId" value={batchId} />

        <Button type="submit" variant="ghost" size="sm" disabled={cancelPending} className="justify-self-start">
          {cancelPending ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Cancelling
            </>
          ) : (
            "Cancel this batch"
          )}
        </Button>
        <p className="text-[0.8rem] leading-relaxed text-ink-500">
          Releases every row in this batch back into the pool, so the next weekly build picks them
          up again. Use this if the batch was built by mistake, before anything has been paid.
        </p>
      </form>
    </div>
  );
}
