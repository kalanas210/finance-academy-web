import type { Metadata } from "next";
import Link from "next/link";

import { PageHero } from "@/components/layout/page-hero";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Empty, Panel, Pill } from "@/components/ui/panel";
import { formatMinor } from "@/lib/money";
import { ordersForStudent, type OrderListItem } from "@/lib/order-queries";
import { requireUser } from "@/lib/session";

/**
 * Every course this student has bought.
 *
 * Same convention as `/account/bookings`: no layout of its own (the root
 * layout must never read `cookies()`/`headers()`), so this page renders its
 * own `PageHero`, and the way in is the "Your orders" card on `/account`
 * rather than a permanent header link.
 */

export const metadata: Metadata = {
  title: "Your orders",
  robots: { index: false, follow: false },
};

const STATUS_LABEL: Record<OrderListItem["status"], string> = {
  pending_payment: "Awaiting payment",
  pending_slip_review: "Bank transfer, under review",
  paid: "Paid",
  slip_rejected: "Bank transfer not accepted",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

function statusTone(status: OrderListItem["status"]): "neutral" | "ok" | "warn" | "muted" {
  if (status === "paid") return "ok";
  if (status === "cancelled" || status === "refunded" || status === "slip_rejected") return "muted";
  return "warn";
}

export default async function AccountOrdersPage() {
  const user = await requireUser("/account/orders");
  const orders = await ordersForStudent(user.id);

  return (
    <>
      <PageHero
        eyebrow="Your courses"
        title="Your orders"
        copy="Every course you have bought, the hours purchased, and where each one has got to."
        breadcrumb="Orders"
      />

      <section className="py-16 lg:py-20">
        <div className="container-site">
          <Panel
            title="Orders"
            action={
              <ButtonLink href="/courses" size="sm">
                Buy another course <Arrow />
              </ButtonLink>
            }
          >
            {orders.length === 0 ? (
              <Empty>Nothing bought yet. Choose a course and how many hours you would like.</Empty>
            ) : (
              <div className="divide-y divide-line">
                {orders.map((order) => (
                  <div
                    key={order.reference}
                    className="flex flex-wrap items-center justify-between gap-3 py-4 first:pt-0"
                  >
                    <div>
                      <Link
                        href={`/account/orders/${order.reference}`}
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
                      <Pill tone={statusTone(order.status)}>
                        {STATUS_LABEL[order.status] ?? order.status}
                      </Pill>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      </section>
    </>
  );
}
