import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ChevronLeft } from "lucide-react";

import { HoursRing } from "@/components/orders/hours-ring";
import { Empty, Panel, Pill, Row, Rows } from "@/components/ui/panel";
import { formatMinor } from "@/lib/money";
import { requireUser } from "@/lib/session";
import { orderDetailForTeacher } from "@/lib/teacher-order-queries";
import { profileForUser } from "@/lib/teacher-queries";

/**
 * One order, from a teacher's side: the same full order-level ring a student
 * and an admin see, never narrowed to just this teacher's own slice of
 * hours - see `orderDetailForTeacher`'s own doc comment for why.
 */

export const metadata: Metadata = { title: "Order" };

const STATUS_LABEL: Record<string, string> = {
  pending_payment: "Awaiting payment",
  pending_slip_review: "Bank transfer, under review",
  paid: "Paid",
  slip_rejected: "Bank transfer not accepted",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

function statusTone(status: string): "neutral" | "ok" | "warn" | "muted" {
  if (status === "paid") return "ok";
  if (status === "cancelled" || status === "refunded" || status === "slip_rejected") return "muted";
  return "warn";
}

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

export default async function TeacherOrderDetailPage({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  const { reference } = await params;
  const user = await requireUser(`/teacher/orders/${reference}`);
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  const detail = await orderDetailForTeacher(reference, profile.id);
  if (!detail) notFound();

  const { order, courseName, categoryPath, hours, sessions } = detail;

  return (
    <div className="grid gap-6">
      <Link
        href="/teacher/orders"
        className="inline-flex items-center gap-1.5 text-[0.85rem] font-semibold text-ink-500 transition-colors hover:text-ink-900"
      >
        <ChevronLeft className="size-4" /> Back to your orders
      </Link>

      <Panel title={courseName}>
        <Rows>
          <Row label="Reference" value={order.reference} />
          <Row
            label="Status"
            value={<Pill tone={statusTone(order.status)}>{STATUS_LABEL[order.status] ?? order.status}</Pill>}
          />
          <Row label="Hours purchased" value={String(order.hoursPurchased)} />
          <Row label="Total" value={formatMinor(order.amountMinor, order.currency)} />
          {categoryPath ? <Row label="Subject" value={categoryPath} /> : null}
          {order.comment ? <Row label="Student's note" value={order.comment} /> : null}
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
      </Panel>

      <Panel title="Sessions">
        {sessions.length === 0 ? (
          <Empty>No sessions have been scheduled against this order yet.</Empty>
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
  );
}
