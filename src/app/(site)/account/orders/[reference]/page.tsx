import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { BankTransferPayment } from "@/components/checkout/bank-transfer-payment";
import { MessageTeacherButton } from "@/components/chat/message-teacher-button";
import { PageHero } from "@/components/layout/page-hero";
import { HoursRing } from "@/components/orders/hours-ring";
import { Empty, Panel, Pill, Row, Rows } from "@/components/ui/panel";
import { formatMinor } from "@/lib/money";
import { hoursSummaryForOrder, orderByReference } from "@/lib/order-queries";
import { requireUser } from "@/lib/session";
import { orderSessionsForStudent } from "@/lib/teacher-order-queries";

export const metadata: Metadata = {
  title: "Your order",
  robots: { index: false, follow: false },
};

/** Only "stripe" and "simulated" ever land on an order's own payment row
    (orders have no rupee or PayPal path); the other two enum members are
    listed anyway so this is exhaustive against `paymentProviderEnum`
    without a default swallowing a real, unexpected value. */
const PAYMENT_METHOD_LABEL: Record<string, string> = {
  stripe: "Card, via Stripe",
  simulated: "Simulated (no money moved)",
  payhere: "PayHere",
  paypal: "PayPal",
  manual: "Manual",
};

const SLIP_LABEL: Record<string, string> = {
  pending: "Under review",
  approved: "Approved",
  rejected: "Not accepted",
};

const SLIP_TONE: Record<string, "neutral" | "ok" | "warn" | "muted"> = {
  pending: "warn",
  approved: "ok",
  rejected: "muted",
};

const STATUS_LABEL: Record<string, string> = {
  pending_payment: "Awaiting payment",
  pending_slip_review: "Bank transfer, under review",
  paid: "Paid",
  slip_rejected: "Bank transfer not accepted",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

const SESSION_STATUS_LABEL: Record<string, string> = {
  held: "Held",
  booked: "Booked",
  completed: "Completed",
  cancelled: "Cancelled",
};

function sessionStatusTone(status: string): "neutral" | "ok" | "warn" | "muted" {
  if (status === "booked" || status === "completed") return "ok";
  if (status === "cancelled") return "muted";
  return "warn";
}

function statusTone(status: string): "neutral" | "ok" | "warn" | "muted" {
  if (status === "paid") return "ok";
  if (status === "cancelled" || status === "refunded" || status === "slip_rejected") return "muted";
  return "warn";
}

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  const { reference } = await params;
  const user = await requireUser(`/account/orders/${reference}`);

  const detail = await orderByReference(reference, user.id);
  if (!detail) notFound();

  const { order, courseName, categoryPath, payment, slip } = detail;
  const hours = await hoursSummaryForOrder(order.id, order.hoursPurchased);
  const sessions = await orderSessionsForStudent(order.id, user.id);
  /* The newest non-cancelled session names the teacher `ensureConversation`
     itself would find for this pair (see `newestOrderSessionLink` in
     `src/lib/chat/access.ts`, same ordering, same filter). Sessions here are
     already ordered `starts_at desc`, so the first match is the same row. */
  const assignedSession = sessions.find((session) => session.status !== "cancelled");

  return (
    <>
      <PageHero
        eyebrow="Your order"
        title={courseName}
        copy={categoryPath || undefined}
        breadcrumb="Orders"
      />

      <section className="py-16 lg:py-20">
        <div className="container-site grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
          <div className="grid gap-6">
            <Panel title="Order">
              <Rows>
                <Row label="Reference" value={order.reference} />
                <Row
                  label="Status"
                  value={<Pill tone={statusTone(order.status)}>{STATUS_LABEL[order.status] ?? order.status}</Pill>}
                />
                <Row label="Hours purchased" value={String(order.hoursPurchased)} />
                <Row label="Total" value={formatMinor(order.amountMinor, order.currency)} />
                {order.comment ? <Row label="Your note" value={order.comment} /> : null}
              </Rows>
            </Panel>

            <Panel title="Hours">
              <HoursRing
                held={hours.held}
                booked={hours.booked}
                completed={hours.completed}
                available={hours.available}
                totalHours={order.hoursPurchased}
              />
              <p className="mt-5 text-[0.8rem] text-ink-400">
                An admin assigns a teacher and a time from your purchased hours.
              </p>
            </Panel>

            <Panel title="Your sessions">
              {sessions.length === 0 ? (
                <Empty>Nothing scheduled yet. This will show each lesson once an admin books one.</Empty>
              ) : (
                <ul className="divide-y divide-line">
                  {sessions.map((session) => (
                    <li key={session.id} className="grid gap-1 py-4 first:pt-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-[0.9375rem] font-semibold text-ink-900">
                          {session.startsAt.toLocaleString("en-NZ", {
                            dateStyle: "medium",
                            timeStyle: "short",
                            timeZone: session.timezone,
                          })}
                        </p>
                        <Pill tone={sessionStatusTone(session.status)}>
                          {SESSION_STATUS_LABEL[session.status] ?? session.status}
                        </Pill>
                      </div>
                      <p className="text-[0.8rem] text-ink-500">
                        {session.teacherName ?? "Teacher no longer on file"} · {session.hours} hour
                        {session.hours === 1 ? "" : "s"}
                      </p>
                      {session.status === "cancelled" && session.cancellationReason ? (
                        <p className="text-[0.8rem] text-ink-400">{session.cancellationReason}</p>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          <aside className="grid content-start gap-6">
            {assignedSession ? (
              <Panel title="Your teacher">
                <p className="mb-4 text-[0.9rem] text-ink-500">
                  {assignedSession.teacherName ?? "Your teacher"} has a lesson scheduled with you
                  on this order.
                </p>
                <MessageTeacherButton
                  teacherProfileId={assignedSession.teacherProfileId}
                  label={
                    assignedSession.teacherName
                      ? `Message ${assignedSession.teacherName}`
                      : "Message your teacher"
                  }
                />
              </Panel>
            ) : null}

            {order.paymentMethod === "bank_transfer" ? (
              <Panel title="Payment">
                <Rows>
                  <Row label="Method" value="Bank transfer" />
                  <Row
                    label="Slip"
                    value={
                      slip ? (
                        <Pill tone={SLIP_TONE[slip.reviewStatus]}>{SLIP_LABEL[slip.reviewStatus]}</Pill>
                      ) : (
                        "Not uploaded"
                      )
                    }
                  />
                </Rows>

                {slip?.reviewStatus === "rejected" && slip.reviewNotes ? (
                  <p className="mt-4 text-[0.9rem] leading-relaxed whitespace-pre-wrap text-ink-700">
                    {slip.reviewNotes}
                  </p>
                ) : null}

                {order.status === "slip_rejected" ? (
                  <div className="mt-5">
                    <BankTransferPayment mode="reupload" orderId={order.id} />
                  </div>
                ) : null}
              </Panel>
            ) : (
              <Panel title="Payment">
                {payment ? (
                  <Rows>
                    <Row label="Method" value={PAYMENT_METHOD_LABEL[payment.provider] ?? payment.provider} />
                    <Row label="Status" value={payment.status} />
                    {payment.provider === "simulated" ? (
                      <Row
                        label="Note"
                        value="No payment keys are configured here, so no money moved for this order."
                      />
                    ) : null}
                    {payment.paidAt ? (
                      <Row label="Paid" value={payment.paidAt.toLocaleString("en-NZ", { dateStyle: "medium", timeStyle: "short" })} />
                    ) : null}
                  </Rows>
                ) : (
                  <p className="text-[0.9rem] text-ink-500">
                    No payment recorded against this order yet.
                  </p>
                )}
              </Panel>
            )}
          </aside>
        </div>
      </section>
    </>
  );
}
