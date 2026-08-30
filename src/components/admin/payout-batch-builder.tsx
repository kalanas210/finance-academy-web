"use client";

import Link from "next/link";
import { useActionState } from "react";
import { CircleAlert, CircleCheck, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Notice, Pill } from "@/components/ui/panel";
import { createWeeklyBatchAction, type BuildBatchState } from "@/lib/payout-actions";
import { formatMinor } from "@/lib/money";

/**
 * The one button that turns eligible ledger rows into a batch.
 *
 * `createWeeklyPayoutBatches` (`src/lib/payouts.ts`) does the actual grouping,
 * the 7-day dispute window, the `simulated`/`manual` exclusion and the
 * payout-details check; this component's whole job is running it and then
 * naming, out loud, every teacher it could not pay and why. A skip that only
 * showed up in a server log would not be a warning, it would be a secret.
 */

const EMPTY: BuildBatchState = {};

const SKIP_REASON_LABEL: Record<string, string> = {
  missing_payout_details: "Missing payout details",
  non_positive_total: "Nothing owed (refunds outweigh bookings)",
};

export function PayoutBatchBuilder() {
  const [state, formAction, pending] = useActionState(createWeeklyBatchAction, EMPTY);

  return (
    <form action={formAction} className="grid gap-5">
      <p className="text-[0.9rem] leading-relaxed text-ink-500">
        Groups every ledger row that is more than 7 days past its lesson, not already in a batch,
        and backed by a real payment, one batch per currency. A teacher missing payout details, or
        whose refunds outweigh their bookings, is left out and named below rather than silently
        skipped.
      </p>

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

      <div>
        <Button type="submit" disabled={pending}>
          {pending ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Building
            </>
          ) : (
            "Build this week's batch"
          )}
        </Button>
      </div>

      {state.batches && state.batches.length > 0 ? (
        <ul className="grid gap-2 border-t border-line pt-5">
          {state.batches.map((batch) => (
            <li
              key={batch.batchId}
              className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas-2 p-4"
            >
              <div>
                <Link
                  href={`/admin/payouts/${batch.batchId}`}
                  className="font-semibold text-brand-700 underline-offset-4 hover:underline"
                >
                  {batch.reference}
                </Link>
                <p className="mt-0.5 text-[0.8rem] text-ink-500">
                  {batch.teacherCount} {batch.teacherCount === 1 ? "teacher" : "teachers"} ·{" "}
                  {batch.currency}
                </p>
              </div>
              <span className="text-[0.9375rem] font-semibold text-ink-900">
                {formatMinor(batch.totalNetMinor, batch.currency)}
              </span>
            </li>
          ))}
        </ul>
      ) : null}

      {state.skipped && state.skipped.length > 0 ? (
        <div className="border-t border-line pt-5">
          <Notice tone="warn" icon={CircleAlert}>
            <p className="font-semibold text-ink-900">
              {state.skipped.length === 1
                ? "1 teacher was left out of this run"
                : `${state.skipped.length} teachers were left out of this run`}
            </p>
            <ul className="mt-3 grid gap-2">
              {state.skipped.map((skip, i) => (
                <li
                  key={`${skip.teacherProfileId}-${skip.currency}-${i}`}
                  className="flex flex-wrap items-center gap-2"
                >
                  <span className="font-semibold text-ink-900">{skip.displayName}</span>
                  <span className="text-ink-500">
                    {skip.currency} {formatMinor(skip.netMinor, skip.currency)}
                  </span>
                  <Pill tone="warn">{SKIP_REASON_LABEL[skip.reason] ?? skip.reason}</Pill>
                </li>
              ))}
            </ul>
          </Notice>
        </div>
      ) : null}
    </form>
  );
}
