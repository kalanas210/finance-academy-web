import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, FileText } from "lucide-react";

import { SlipDecisionForm } from "@/components/admin/slip-decision-form";
import { ButtonLink } from "@/components/ui/button";
import { Panel, Pill, Row, Rows } from "@/components/ui/panel";
import { requireAdmin } from "@/lib/admin-session";
import { transferDetail } from "@/lib/bank-transfer-queries";
import { formatMinor } from "@/lib/money";

/**
 * One bank transfer, and the decision that closes it.
 *
 * Layout lifted from `/admin/reports/[id]/page.tsx`'s two-column split: the
 * main column is for reading (the order, the course, the student, the slip
 * itself), the aside is for acting on it, exactly the same split the lesson
 * detail page and the report detail page already use.
 */

export const metadata: Metadata = { title: "Bank transfer" };

const STATUS_LABEL: Record<string, string> = {
  pending_payment: "Awaiting payment",
  pending_slip_review: "Pending review",
  paid: "Approved",
  slip_rejected: "Rejected",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

function statusTone(status: string): "ok" | "warn" | "muted" {
  if (status === "paid") return "ok";
  if (status === "slip_rejected") return "muted";
  return "warn";
}

export default async function AdminTransferDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  /* Repeated from the layout on purpose. A page rendered on its own, or a
     layout that stops being reached, must still refuse. This `requireAdmin` is
     admin-session's, which reads the admin cookie against admin_users; the
     public session module's function of the same name is gone, and an import
     that drifts back to it would reopen the panel to any public account. */
  await requireAdmin("/admin");

  const { id } = await params;
  const detail = await transferDetail(id);
  if (!detail || detail.order.paymentMethod !== "bank_transfer") notFound();

  const { order, courseName, studentName, studentEmail, slip } = detail;

  return (
    <>
      <Link
        href="/admin/payments/transfers"
        className="inline-flex items-center gap-1.5 text-[0.85rem] font-semibold text-ink-500 transition-colors hover:text-ink-900"
      >
        <ChevronLeft className="size-4" /> Back to bank transfers
      </Link>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {/* The page's own <h1>: the S13 shell's topbar replaced the hero
            band that used to carry the section's only one, above every page. */}
        <h1 className="text-[clamp(1.5rem,3vw,2rem)]">{courseName}</h1>
        <Pill tone={statusTone(order.status)}>{STATUS_LABEL[order.status] ?? order.status}</Pill>
      </div>
      <p className="mt-2 text-[0.9rem] text-ink-500">
        {order.reference} · {studentName ?? "Account no longer on file"}
        {studentEmail ? ` (${studentEmail})` : ""}
      </p>

      <div className="mt-7 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid content-start gap-6">
          <Panel title="Order">
            <Rows>
              <Row label="Course" value={courseName} />
              <Row label="Hours purchased" value={String(order.hoursPurchased)} />
              <Row label="Total" value={formatMinor(order.amountMinor, order.currency)} />
              {order.comment ? <Row label="Student's note" value={order.comment} /> : null}
            </Rows>
          </Panel>

          <Panel title="The slip">
            {slip ? (
              <div>
                <div className="flex items-center gap-3 rounded-xl border border-line bg-canvas p-4">
                  <FileText className="size-5 shrink-0 text-brand-600" />
                  <div className="min-w-0">
                    <p className="truncate text-[0.9rem] font-semibold text-ink-900">
                      {slip.originalFilename ?? "Transfer slip"}
                    </p>
                    <p className="mt-1 text-[0.8rem] text-ink-400">
                      Uploaded {slip.createdAt.toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short" })}
                    </p>
                  </div>
                </div>

                <ButtonLink
                  href={`/api/bank-transfer-slips/${slip.id}`}
                  target="_blank"
                  rel="noreferrer"
                  variant="outline"
                  size="sm"
                  className="mt-4"
                >
                  View slip
                </ButtonLink>

                {slip.reviewStatus !== "pending" && slip.reviewNotes ? (
                  <p className="mt-4 text-[0.9rem] leading-relaxed whitespace-pre-wrap text-ink-700">
                    {slip.reviewNotes}
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="text-[0.9rem] text-ink-500">No slip has been uploaded against this order.</p>
            )}
          </Panel>
        </div>

        <aside className="pin-tall grid content-start gap-6">
          {slip && slip.reviewStatus === "pending" ? (
            <Panel title="Decide">
              <SlipDecisionForm orderId={order.id} />
            </Panel>
          ) : (
            <Panel title="What was decided">
              {slip ? (
                <Rows>
                  <Row
                    label="Decision"
                    value={<Pill tone={slip.reviewStatus === "approved" ? "ok" : "muted"}>{slip.reviewStatus === "approved" ? "Approved" : "Rejected"}</Pill>}
                  />
                  {slip.reviewedAt ? (
                    <Row
                      label="Decided"
                      value={slip.reviewedAt.toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short" })}
                    />
                  ) : null}
                  {slip.reviewNotes ? <Row label="Note" value={slip.reviewNotes} /> : null}
                </Rows>
              ) : (
                <p className="text-[0.9rem] text-ink-500">There is nothing to decide yet.</p>
              )}
            </Panel>
          )}
        </aside>
      </div>
    </>
  );
}
