import type { Metadata } from "next";
import Link from "next/link";
import { Banknote } from "lucide-react";

import { Empty, Pill } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import { requireAdmin } from "@/lib/admin-session";
import {
  pendingTransfersCount,
  transfersQueue,
  type TransferFilter,
  type TransferQueueRow,
} from "@/lib/bank-transfer-queries";
import { formatMinor } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * The bank-transfer approval queue.
 *
 * Layout lifted from `/admin/reports/page.tsx`: a stat tile, a filter row,
 * an oldest-first list. Simpler than reports because there is no clock
 * ticking here - a slip either waits, or it has been decided.
 */

export const metadata: Metadata = { title: "Bank transfers" };

const COLUMNS = "sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_140px_120px]";

const FILTERS: { value: TransferFilter; label: string }[] = [
  { value: "pending", label: "Pending" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Rejected" },
  { value: "all", label: "All" },
];

const STATUS_LABEL: Record<string, string> = {
  pending_slip_review: "Pending review",
  paid: "Approved",
  slip_rejected: "Rejected",
};

function statusTone(status: string): "ok" | "warn" | "muted" {
  if (status === "paid") return "ok";
  if (status === "slip_rejected") return "muted";
  return "warn";
}

export default async function AdminTransfersPage({
  searchParams,
}: {
  searchParams: Promise<{ filter?: string }>;
}) {
  /* Repeated from the layout on purpose. A page rendered on its own, or a
     layout that stops being reached, must still refuse. This `requireAdmin` is
     admin-session's, which reads the admin cookie against admin_users; the
     public session module's function of the same name is gone, and an import
     that drifts back to it would reopen the panel to any public account. */
  await requireAdmin("/admin");

  const { filter } = await searchParams;
  const active: TransferFilter = FILTERS.some((f) => f.value === filter)
    ? (filter as TransferFilter)
    : "pending";

  const [pendingCount, rows] = await Promise.all([pendingTransfersCount(), transfersQueue(active)]);

  return (
    <>
      {/* The page's own <h1>: the S13 shell's topbar replaced the hero band
          that used to carry the section's only one, above every page. */}
      <h1 className="text-[clamp(1.5rem,3vw,2rem)]">Bank transfers</h1>
      <p className="mt-2 max-w-2xl text-[0.9rem] leading-relaxed text-ink-500">
        A student who pays by bank transfer uploads a receipt against their order. Approving marks
        the order paid, exactly like a card payment; rejecting asks them to upload a new one
        against the same order.
      </p>

      <div className="mt-7 grid gap-5 sm:max-w-xs">
        <Reveal className="h-full">
          <Link
            href="/admin/payments/transfers?filter=pending"
            className="flex h-full flex-col rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] transition-all duration-400 ease-[cubic-bezier(.16,1,.3,1)] hover:-translate-y-1 hover:border-brand-400 hover:shadow-[var(--shadow-lift)]"
          >
            <span className="grid size-10 place-items-center rounded-xl bg-brand-50 text-brand-700">
              <Banknote className="size-5" />
            </span>
            <span className="mt-5 text-[2rem] leading-none font-semibold tracking-[-0.03em] text-ink-900">
              {pendingCount}
            </span>
            <span className="mt-2 text-[0.9375rem] font-semibold text-ink-900">Waiting for review</span>
            <span className="mt-1.5 text-[0.85rem] leading-relaxed text-ink-500">
              Slips uploaded and not yet approved or rejected.
            </span>
          </Link>
        </Reveal>
      </div>

      <div className="mt-7 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <Link
            key={f.value}
            href={`/admin/payments/transfers?filter=${f.value}`}
            aria-current={active === f.value ? "page" : undefined}
            className={cn(
              "rounded-[6px] border px-4 py-2.5 text-[0.85rem] font-semibold transition-colors duration-200",
              active === f.value
                ? "border-accent-400 bg-accent-400 text-pine-950"
                : "border-line-strong bg-white text-ink-700 hover:border-brand-400 hover:text-brand-700",
            )}
          >
            {f.label}
          </Link>
        ))}
      </div>

      <p className="mt-5 text-[0.85rem] text-ink-400">
        {rows.length === 1 ? "1 transfer" : `${rows.length} transfers`} in this view, oldest first.
      </p>

      {rows.length === 0 ? (
        <div className="mt-6">
          <Empty>
            {active === "pending"
              ? "Nothing is waiting on a decision right now."
              : "Nothing is in this view."}
          </Empty>
        </div>
      ) : (
        <div className="mt-6">
          <div className={`hidden border-b border-line pb-3 text-[0.8rem] font-semibold text-ink-700 sm:grid sm:gap-4 ${COLUMNS}`}>
            <span>Course</span>
            <span>Student</span>
            <span>Amount</span>
            <span>Status</span>
          </div>

          <ul className="divide-y divide-line">
            {rows.map((row: TransferQueueRow) => (
              <li key={row.orderId} className={`grid gap-1.5 py-4 sm:gap-4 ${COLUMNS}`}>
                <div className="min-w-0">
                  <Link
                    href={`/admin/payments/transfers/${row.orderId}`}
                    className="text-[0.9375rem] font-semibold text-ink-900 underline-offset-4 transition-colors hover:text-brand-700 hover:underline"
                  >
                    {row.courseName}
                  </Link>
                  <span className="mt-1 block text-[0.8rem] text-ink-400">{row.reference}</span>
                </div>

                <span className="min-w-0 truncate text-[0.9rem] text-ink-700">
                  {row.studentName ?? "Account no longer on file"}
                </span>

                <span className="text-[0.9rem] text-ink-700">{formatMinor(row.amountMinor, row.currency)}</span>

                <span>
                  <Pill tone={statusTone(row.status)}>{STATUS_LABEL[row.status] ?? row.status}</Pill>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}
