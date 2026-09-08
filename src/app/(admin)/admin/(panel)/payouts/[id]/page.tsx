import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, Download } from "lucide-react";

import { PayoutBatchActions } from "@/components/admin/payout-batch-actions";
import { ButtonLink } from "@/components/ui/button";
import { Empty, Panel, Pill, Row, Rows } from "@/components/ui/panel";
import { requireAdmin } from "@/lib/admin-session";
import { formatMinor } from "@/lib/money";
import { payoutBatchDetail } from "@/lib/payouts";
import type { PayoutBatch } from "@/lib/db/schema";

/**
 * One payout batch: who is in it, and the two things an admin does with it.
 *
 * The CSV link is a plain navigation to a Route Handler, not a form action:
 * `Content-Disposition: attachment` on the response is what turns the click
 * into a download without leaving this page, exactly like the recording
 * player's own "open in a new tab" link. Mark-paid and cancel are Server
 * Actions with their own confirm step, in `PayoutBatchActions`.
 */

export const metadata: Metadata = { title: "Payout batch" };

const STATUS_LABEL: Record<PayoutBatch["status"], string> = {
  draft: "Being prepared",
  ready: "Exported, awaiting payment",
  paid: "Paid",
  cancelled: "Cancelled",
};

const STATUS_TONE: Record<PayoutBatch["status"], "neutral" | "ok" | "warn" | "muted"> = {
  draft: "neutral",
  ready: "warn",
  paid: "ok",
  cancelled: "muted",
};

export default async function AdminPayoutBatchPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  /* admin-session's `requireAdmin`, not the deleted public one: an administrator
     is a row in admin_users now, never a flag on a public account. Repeated from
     the layout because a page rendered on its own must still refuse. */
  await requireAdmin("/admin/payouts");

  const { id } = await params;
  const detail = await payoutBatchDetail(id);
  if (!detail) notFound();

  const { batch, lines } = detail;
  const format = batch.currency === "LKR" ? "a Wise Business batch upload" : "a bank transfer list";

  return (
    <>
      <Link
        href="/admin/payouts"
        className="inline-flex items-center gap-1.5 text-[0.85rem] font-semibold text-ink-500 transition-colors hover:text-ink-900"
      >
        <ChevronLeft className="size-4" /> Back to payouts
      </Link>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {/* The page's own <h1>: the S13 shell's topbar replaced the hero
            band that used to carry the section's only one, above every page. */}
        <h1 className="text-[clamp(1.5rem,3vw,2rem)]">{batch.reference}</h1>
        <Pill tone={STATUS_TONE[batch.status]}>{STATUS_LABEL[batch.status]}</Pill>
      </div>
      <p className="mt-2 text-[0.9rem] text-ink-500">
        {lines.length} {lines.length === 1 ? "teacher" : "teachers"} · {batch.currency} ·{" "}
        {formatMinor(batch.totalNetMinor, batch.currency)} total
      </p>

      <div className="mt-7 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid content-start gap-6">
          <Panel title="Who is being paid">
            {lines.length === 0 ? (
              <Empty>This batch has no rows.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {lines.map((line) => (
                  <li key={line.teacherProfileId} className="grid gap-1.5 py-4 sm:grid-cols-[1fr_auto] sm:items-center sm:gap-4">
                    <div className="min-w-0">
                      <p className="text-[0.9375rem] font-semibold text-ink-900">{line.displayName}</p>
                      <p className="mt-0.5 text-[0.8rem] text-ink-500">
                        {line.rowCount} {line.rowCount === 1 ? "booking" : "bookings"} ·{" "}
                        {line.payoutBankName || "No bank on file"}
                        {line.payoutAccountNumber ? ` · ${maskAccount(line.payoutAccountNumber)}` : ""}
                      </p>
                    </div>
                    <span className="text-[0.9375rem] font-semibold text-ink-900">
                      {formatMinor(line.netMinor, batch.currency)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <aside className="grid content-start gap-6">
          <Panel title="Export">
            <p className="text-[0.85rem] leading-relaxed text-ink-500">
              Downloads {format}, matching this batch&apos;s currency. Every download is logged against
              your account.
            </p>
            <ButtonLink
              href={`/api/admin/payouts/${batch.id}/export`}
              variant="outline"
              size="sm"
              className="mt-4"
            >
              <Download className="size-4" /> Download CSV
            </ButtonLink>
            {batch.exportedAt ? (
              <p className="mt-3 text-[0.78rem] text-ink-400">
                First exported {formatDate(batch.exportedAt)}.
              </p>
            ) : null}
          </Panel>

          <Panel title="Batch details">
            <Rows>
              <Row label="Currency" value={batch.currency} />
              <Row
                label="Period"
                value={
                  batch.periodStart && batch.periodEnd
                    ? `${formatDate(batch.periodStart)} to ${formatDate(batch.periodEnd)}`
                    : "Not recorded"
                }
              />
              <Row label="Total" value={formatMinor(batch.totalNetMinor, batch.currency)} />
              <Row label="Created" value={formatDate(batch.createdAt)} />
              <Row label="Paid" value={batch.paidAt ? formatDate(batch.paidAt) : "Not yet"} />
            </Rows>
          </Panel>

          <Panel title="Close it out">
            <PayoutBatchActions batchId={batch.id} status={batch.status} />
          </Panel>
        </aside>
      </div>
    </>
  );
}

/* ── Small helpers, local to this page ─────────────────────────────────── */

/** Every digit but the last four, so a support screen does not print a whole
    account number where anyone glancing at a shared monitor can read it. */
function maskAccount(value: string) {
  const digits = value.replace(/\s+/g, "");
  if (digits.length <= 4) return digits;
  return `••••${digits.slice(-4)}`;
}

function formatDate(value: Date) {
  return new Intl.DateTimeFormat("en-NZ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(value);
}
