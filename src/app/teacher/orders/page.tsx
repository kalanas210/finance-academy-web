import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";

import { Empty, Panel, Pill } from "@/components/ui/panel";
import { formatMinor } from "@/lib/money";
import { requireUser } from "@/lib/session";
import { ordersForTeacher, type TeacherOrderListItem } from "@/lib/teacher-order-queries";
import { profileForUser } from "@/lib/teacher-queries";

/**
 * Every order this teacher has a session against.
 *
 * The gate is repeated from the layout rather than trusted, the same house
 * convention `/teacher/bookings` already documents: a page rendered on its
 * own, or a layout that stops being reached, must still refuse.
 */

export const metadata: Metadata = {
  title: "Your orders",
  robots: { index: false, follow: false },
};

const STATUS_LABEL: Record<TeacherOrderListItem["status"], string> = {
  pending_payment: "Awaiting payment",
  pending_slip_review: "Bank transfer, under review",
  paid: "Paid",
  slip_rejected: "Bank transfer not accepted",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

function statusTone(status: TeacherOrderListItem["status"]): "neutral" | "ok" | "warn" | "muted" {
  if (status === "paid") return "ok";
  if (status === "cancelled" || status === "refunded" || status === "slip_rejected") return "muted";
  return "warn";
}

export default async function TeacherOrdersPage() {
  const user = await requireUser("/teacher/orders");
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  const orders = await ordersForTeacher(profile.id);

  return (
    <Panel title="Your orders">
      {orders.length === 0 ? (
        <Empty>No student order has a session scheduled against you yet.</Empty>
      ) : (
        <div className="divide-y divide-line">
          {orders.map((order) => (
            <div
              key={order.reference}
              className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0"
            >
              <div>
                <Link
                  href={`/teacher/orders/${order.reference}`}
                  className="font-semibold text-ink-900 underline-offset-4 hover:underline"
                >
                  {order.courseName}
                </Link>
                <p className="mt-1 text-[0.8rem] text-ink-400">
                  {order.categoryPath ? `${order.categoryPath} · ` : ""}
                  {order.hoursPurchased} {order.hoursPurchased === 1 ? "hour" : "hours"}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-[0.9rem] text-ink-700">
                  {formatMinor(order.amountMinor, order.currency)}
                </span>
                <Pill tone={statusTone(order.status)}>{STATUS_LABEL[order.status] ?? order.status}</Pill>
              </div>
            </div>
          ))}
        </div>
      )}
    </Panel>
  );
}
