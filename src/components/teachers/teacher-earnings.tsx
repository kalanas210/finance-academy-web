import { Banknote, Wallet } from "lucide-react";

import { PayoutDetailsForm } from "@/components/teachers/payout-details-form";
import { Empty, Notice, Panel, Pill } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import { formatMinor } from "@/lib/money";
import {
  hasPayoutDetails,
  type PayoutDetails,
  type TeacherLedgerRow,
  type TeacherLedgerTotal,
  type TeacherPayoutDetails,
  type TeacherPayoutHistoryRow,
} from "@/lib/payouts";

/**
 * A teacher's own money: what they have earned, what is still on its way, and
 * where we send it.
 *
 * Three lists and one form, in the order a teacher actually wants them: the
 * headline totals first, then the activity behind those totals, then the
 * history of batches already run, then the details that decide whether the
 * next batch can pay them at all. Every amount here goes through
 * `formatMinor`, the same helper a receipt or a checkout page uses, so a
 * teacher never reads a number in a different style from the one their
 * student saw.
 */

const NO_DETAILS: PayoutDetails = {
  payoutAccountName: null,
  payoutBankName: null,
  payoutBranch: null,
  payoutAccountNumber: null,
  payoutSwiftBic: null,
  payoutEmail: null,
};

const BATCH_STATUS_LABEL: Record<TeacherPayoutHistoryRow["status"], string> = {
  draft: "Being prepared",
  ready: "Ready to pay",
  paid: "Paid",
  cancelled: "Cancelled",
};

const BATCH_STATUS_TONE: Record<TeacherPayoutHistoryRow["status"], "neutral" | "ok" | "warn" | "muted"> = {
  draft: "neutral",
  ready: "warn",
  paid: "ok",
  cancelled: "muted",
};

type Props = {
  totals: TeacherLedgerTotal[];
  rows: TeacherLedgerRow[];
  history: TeacherPayoutHistoryRow[];
  payoutDetails: TeacherPayoutDetails | null;
};

export function TeacherEarnings({ totals, rows, history, payoutDetails }: Props) {
  const detailsForCheck: PayoutDetails = payoutDetails ?? NO_DETAILS;

  return (
    <div className="grid gap-6">
      <Reveal>
        <Panel title="What you have earned">
          {totals.length === 0 ? (
            <Empty>
              Nothing has been booked and paid for yet. Once a student pays for a lesson, your
              share appears here.
            </Empty>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {totals.map((total) => (
                <div
                  key={total.currency}
                  className="rounded-xl border border-line bg-canvas-2 p-5"
                >
                  <p className="text-[0.8rem] font-semibold text-ink-500">{total.currency}</p>
                  <p className="mt-1.5 text-[1.5rem] font-semibold tracking-[-0.02em] text-ink-900">
                    {formatMinor(total.netMinor, total.currency)}
                  </p>
                  <p className="mt-1 text-[0.8rem] text-ink-500">net, after our 20% commission</p>
                  <div className="mt-3 grid gap-1 border-t border-line pt-3 text-[0.8rem] text-ink-500">
                    <span>Gross {formatMinor(total.grossMinor, total.currency)}</span>
                    <span>Commission {formatMinor(total.commissionMinor, total.currency)}</span>
                    <span>
                      {total.count} {total.count === 1 ? "booking" : "bookings"}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
          <p className="mt-5 text-[0.8rem] leading-relaxed text-ink-500">
            This excludes demo bookings made while no payment provider was configured. They still
            show in the activity below, clearly marked, because they really happened; they are
            just never money a payout batch will pick up.
          </p>
        </Panel>
      </Reveal>

      <Reveal delay={0.05}>
        <Panel title="Recent activity">
          {rows.length === 0 ? (
            <Empty>Your bookings will show up here as soon as one is paid for.</Empty>
          ) : (
            <div className="mt-1">
              <div
                className={`hidden border-b border-line pb-3 text-[0.8rem] font-semibold text-ink-700 sm:grid sm:gap-4 ${LEDGER_COLUMNS}`}
              >
                <span>When</span>
                <span>Booking</span>
                <span>Type</span>
                <span>Amount</span>
                <span>Status</span>
              </div>
              <ul className="divide-y divide-line">
                {rows.map((row) => (
                  <li key={row.id} className={`grid gap-1.5 py-4 sm:items-center sm:gap-4 ${LEDGER_COLUMNS}`}>
                    <span className="text-[0.85rem] text-ink-500">{formatDate(row.createdAt)}</span>
                    <span className="min-w-0 text-[0.9rem] text-ink-900">
                      {row.bookingReference ? (
                        <span className="block truncate font-semibold">{row.bookingReference}</span>
                      ) : (
                        <span className="block truncate text-ink-400">No booking on file</span>
                      )}
                      {row.startsAt ? (
                        <span className="mt-0.5 block truncate text-[0.8rem] text-ink-500">
                          Lesson {formatDate(row.startsAt)}
                        </span>
                      ) : null}
                    </span>
                    <span className="text-[0.9rem] text-ink-700">{TYPE_LABEL[row.type]}</span>
                    <span className="text-[0.9rem]">
                      <span
                        className={
                          row.netMinor < 0 ? "font-semibold text-ink-700" : "font-semibold text-ink-900"
                        }
                      >
                        {formatSigned(row.netMinor, row.currency)}
                      </span>
                      <span className="mt-0.5 block text-[0.78rem] text-ink-400">
                        gross {formatSigned(row.grossMinor, row.currency)}, commission{" "}
                        {formatSigned(row.commissionMinor, row.currency)}
                      </span>
                    </span>
                    <span className="mt-1 sm:mt-0">
                      {!row.payable ? (
                        <Pill tone="muted">Demo, not paid</Pill>
                      ) : row.payoutBatchId ? (
                        <Pill tone="ok">In a batch</Pill>
                      ) : (
                        <Pill tone="neutral">Awaiting payout</Pill>
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </Reveal>

      <Reveal delay={0.1}>
        <Panel title="Payout history">
          {history.length === 0 ? (
            <Empty>No payout batch has included you yet.</Empty>
          ) : (
            <ul className="divide-y divide-line">
              {history.map((batch) => (
                <li
                  key={batch.batchId}
                  className="flex flex-wrap items-center justify-between gap-3 py-4"
                >
                  <div className="min-w-0">
                    <p className="text-[0.9375rem] font-semibold text-ink-900">{batch.reference}</p>
                    <p className="mt-0.5 text-[0.8rem] text-ink-500">
                      {batch.periodStart && batch.periodEnd
                        ? `${formatDate(batch.periodStart)} to ${formatDate(batch.periodEnd)}`
                        : "Period not recorded"}{" "}
                      · {batch.rowCount} {batch.rowCount === 1 ? "booking" : "bookings"}
                    </p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-[0.9375rem] font-semibold text-ink-900">
                      {formatMinor(batch.netMinor, batch.currency)}
                    </span>
                    <Pill tone={BATCH_STATUS_TONE[batch.status]}>{BATCH_STATUS_LABEL[batch.status]}</Pill>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </Reveal>

      <Reveal delay={0.15}>
        <Panel title="Payout details">
          <Notice tone="info" icon={Wallet}>
            We pay teachers by direct bank transfer once a booking is 7 days past its lesson date,
            in a weekly batch. Sri Lankan rupee payouts go out as a Wise Business transfer and need
            a branch and a SWIFT/BIC code on top of the basics; every other currency just needs the
            account itself. Only admins preparing a payout batch can see any of this. It is never
            shown to students.
          </Notice>

          {totals.length > 0 ? (
            <div className="mt-5 grid gap-2">
              {totals.map((total) => {
                const ready = hasPayoutDetails(detailsForCheck, total.currency);
                return (
                  <div key={total.currency} className="flex items-center gap-2.5 text-[0.85rem]">
                    <Banknote className="size-4 shrink-0 text-ink-400" />
                    <span className="font-semibold text-ink-700">{total.currency}:</span>
                    {ready ? (
                      <Pill tone="ok">Ready to be paid</Pill>
                    ) : (
                      <Pill tone="warn">Missing details</Pill>
                    )}
                  </div>
                );
              })}
            </div>
          ) : null}

          <div className="mt-6 border-t border-line pt-6">
            <PayoutDetailsForm details={payoutDetails} />
          </div>
        </Panel>
      </Reveal>
    </div>
  );
}

/* ── Small helpers, local to this component ─────────────────────────────── */

const LEDGER_COLUMNS = "sm:grid-cols-[100px_minmax(0,1.3fr)_90px_minmax(0,1fr)_130px]";

const TYPE_LABEL: Record<TeacherLedgerRow["type"], string> = {
  booking: "Lesson",
  refund: "Refund",
  adjustment: "Adjustment",
};

/** A negative amount (a refund's compensating row) reads as "-NZ$140", not
    "NZ$-140": the sign belongs in front of the whole thing, not spliced into
    the middle of a currency prefix. */
function formatSigned(minor: number, currency: TeacherLedgerRow["currency"]) {
  if (minor >= 0) return formatMinor(minor, currency);
  return `-${formatMinor(-minor, currency)}`;
}

/**
 * A date, read in UTC.
 *
 * These are payout housekeeping dates (when a ledger row landed, a batch's
 * period), not the lesson times a booking already renders in its own zone
 * elsewhere on the site, so there is no "the teacher's own zone" to reach for
 * here. UTC is a fixed, stated choice rather than the server's local zone.
 */
function formatDate(value: Date) {
  return new Intl.DateTimeFormat("en-NZ", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(value);
}
