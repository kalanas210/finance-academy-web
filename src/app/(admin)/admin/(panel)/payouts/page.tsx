import type { Metadata } from "next";
import Link from "next/link";
import { Banknote, Clock3, TriangleAlert } from "lucide-react";

import { PayoutBatchBuilder } from "@/components/admin/payout-batch-builder";
import { Empty, Panel, Pill } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import { requireAdmin } from "@/lib/admin-session";
import { formatMinor } from "@/lib/money";
import { payoutBatchList, payoutDashboardCounts } from "@/lib/payouts";
import type { PayoutBatch } from "@/lib/db/schema";

/**
 * The weekly payout run.
 *
 * One button that builds a batch, and the batches that already exist. Nothing
 * here decides what belongs in a batch: `createWeeklyPayoutBatches` in
 * `src/lib/payouts.ts` is the one definition of eligibility, the 7-day dispute
 * window, and which providers never moved real money, and this screen only
 * triggers it and shows what it did.
 */

export const metadata: Metadata = { title: "Payouts" };

const STATUS_LABEL: Record<PayoutBatch["status"], string> = {
  draft: "Draft",
  ready: "Exported",
  paid: "Paid",
  cancelled: "Cancelled",
};

const STATUS_TONE: Record<PayoutBatch["status"], "neutral" | "ok" | "warn" | "muted"> = {
  draft: "neutral",
  ready: "warn",
  paid: "ok",
  cancelled: "muted",
};

const COLUMNS = "sm:grid-cols-[minmax(0,1fr)_110px_minmax(0,1fr)_120px_130px]";

export default async function AdminPayoutsPage() {
  /* admin-session's `requireAdmin`, not the deleted public one: an administrator
     is a row in admin_users now, never a flag on a public account. Repeated from
     the layout because a page rendered on its own must still refuse. */
  await requireAdmin("/admin/payouts");

  const [counts, batches] = await Promise.all([payoutDashboardCounts(), payoutBatchList()]);

  const stats = [
    {
      icon: Clock3,
      value: counts.draftBatches,
      label: "Batches being prepared",
      copy: "Built, not yet exported to a CSV.",
    },
    {
      icon: Banknote,
      value: counts.readyBatches,
      label: "Exported, awaiting payment",
      copy: "The CSV has been downloaded. Mark paid once the transfer is made.",
    },
    {
      icon: TriangleAlert,
      value: counts.teachersMissingDetails,
      label: "Teachers missing payout details",
      copy: "Approved, live, and without enough on file to pay them.",
    },
  ];

  return (
    <>
      {/* The page's own <h1>: the S13 shell's topbar replaced the hero band
          that used to carry the section's only one, above every page. */}
      <h1 className="text-[clamp(1.5rem,3vw,2rem)]">Payouts</h1>
      <p className="mt-2 max-w-2xl text-[0.9rem] leading-relaxed text-ink-500">
        A batch is one currency&apos;s worth of a payout run, however many teachers are in it, the same
        way a Wise Business upload or a bank&apos;s own batch transfer is one file with many
        recipients. Marking one paid is audit-logged and shows up on every teacher&apos;s own earnings
        page immediately.
      </p>

      <div className="mt-7 grid gap-5 sm:grid-cols-3">
        {stats.map((stat, i) => (
          <Reveal key={stat.label} delay={i * 0.06}>
            <div className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)]">
              <span className="grid size-10 place-items-center rounded-xl bg-brand-50 text-brand-700">
                <stat.icon className="size-5" />
              </span>
              <span className="mt-5 block text-[2rem] leading-none font-semibold tracking-[-0.03em] text-ink-900">
                {stat.value}
              </span>
              <span className="mt-2 block text-[0.9375rem] font-semibold text-ink-900">
                {stat.label}
              </span>
              <span className="mt-1.5 block text-[0.85rem] leading-relaxed text-ink-500">
                {stat.copy}
              </span>
            </div>
          </Reveal>
        ))}
      </div>

      <div className="mt-10 lg:mt-14">
        <Panel title="Build this week's batch">
          <PayoutBatchBuilder />
        </Panel>
      </div>

      <div className="mt-8">
        <Panel title="Every batch">
          {batches.length === 0 ? (
            <Empty>No batch has been built yet.</Empty>
          ) : (
            <div>
              <div
                className={`hidden border-b border-line pb-3 text-[0.8rem] font-semibold text-ink-700 sm:grid sm:gap-4 ${COLUMNS}`}
              >
                <span>Reference</span>
                <span>Currency</span>
                <span>Period</span>
                <span>Total</span>
                <span>Status</span>
              </div>
              <ul className="divide-y divide-line">
                {batches.map((batch) => (
                  <li key={batch.id} className={`grid gap-1.5 py-4 sm:items-center sm:gap-4 ${COLUMNS}`}>
                    <Link
                      href={`/admin/payouts/${batch.id}`}
                      className="text-[0.9375rem] font-semibold text-ink-900 underline-offset-4 transition-colors hover:text-brand-700 hover:underline"
                    >
                      {batch.reference}
                    </Link>
                    <span className="text-[0.9rem] text-ink-700">{batch.currency}</span>
                    <span className="text-[0.9rem] text-ink-700">
                      {batch.periodStart && batch.periodEnd
                        ? `${formatDay(batch.periodStart)} to ${formatDay(batch.periodEnd)}`
                        : "Not recorded"}
                    </span>
                    <span className="text-[0.9rem] font-semibold text-ink-900">
                      {formatMinor(batch.totalNetMinor, batch.currency)}
                    </span>
                    <span className="mt-1 sm:mt-0">
                      <Pill tone={STATUS_TONE[batch.status]}>{STATUS_LABEL[batch.status]}</Pill>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>
    </>
  );
}

function formatDay(value: Date) {
  return new Intl.DateTimeFormat("en-NZ", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  }).format(value);
}
