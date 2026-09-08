import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock } from "lucide-react";

import { Empty, Pill } from "@/components/ui/panel";
import { ordersNeedingScheduling } from "@/lib/admin-scheduling-queries";
import { requireAdmin } from "@/lib/admin-session";
import { formatMinor } from "@/lib/money";

/**
 * The admin scheduling queue.
 *
 * Layout lifted from `/admin/payments/transfers/page.tsx`: a plain list,
 * oldest first, no filter row needed yet since there is only one queue
 * (there is no "already scheduled" view here - once an order has no hours
 * left, `ordersNeedingScheduling` simply stops listing it, and its full
 * session history is still readable from its own detail page by reference).
 */

export const metadata: Metadata = { title: "Orders" };

const COLUMNS = "sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_140px_140px]";

const STATUS_LABEL: Record<string, string> = {
  paid: "Ready to schedule",
  pending_slip_review: "Awaiting slip review",
};

export default async function AdminOrdersPage() {
  /* admin-session's `requireAdmin`, not the deleted public one: an administrator
     is a row in admin_users now, never a flag on a public account. Repeated from
     the layout because a page rendered on its own must still refuse. */
  await requireAdmin("/admin");

  const rows = await ordersNeedingScheduling();

  return (
    <>
      {/* The page's own <h1>: the S13 shell's topbar replaced the hero band
          that used to carry the section's only one, above every page. */}
      <h1 className="text-[clamp(1.5rem,3vw,2rem)]">Orders</h1>
      <p className="mt-2 max-w-2xl text-[0.9rem] leading-relaxed text-ink-500">
        Every paid order still holding hours to assign, and every bank-transfer order still waiting on
        a slip decision. Assigning a teacher and a time comes from a course&rsquo;s purchased hours
        here; a bank transfer&rsquo;s own decision still happens on the transfers screen.
      </p>

      <p className="mt-6 text-[0.85rem] text-ink-400">
        {rows.length === 1 ? "1 order" : `${rows.length} orders`} need attention, oldest first.
      </p>

      {rows.length === 0 ? (
        <div className="mt-6">
          <Empty>Nothing is waiting on scheduling right now.</Empty>
        </div>
      ) : (
        <div className="mt-6">
          <div className={`hidden border-b border-line pb-3 text-[0.8rem] font-semibold text-ink-700 sm:grid sm:gap-4 ${COLUMNS}`}>
            <span>Course</span>
            <span>Student</span>
            <span>Hours left</span>
            <span>Status</span>
          </div>

          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={row.orderId} className={`grid gap-1.5 py-4 sm:gap-4 ${COLUMNS}`}>
                <div className="min-w-0">
                  {row.status === "pending_slip_review" ? (
                    <Link
                      href={`/admin/payments/transfers/${row.orderId}`}
                      className="text-[0.9375rem] font-semibold text-ink-900 underline-offset-4 transition-colors hover:text-brand-700 hover:underline"
                    >
                      {row.courseName}
                    </Link>
                  ) : (
                    <Link
                      href={`/admin/orders/${row.reference}`}
                      className="text-[0.9375rem] font-semibold text-ink-900 underline-offset-4 transition-colors hover:text-brand-700 hover:underline"
                    >
                      {row.courseName}
                    </Link>
                  )}
                  <span className="mt-1 block text-[0.8rem] text-ink-400">
                    {row.reference} · {formatMinor(row.amountMinor, row.currency)}
                  </span>
                </div>

                <span className="min-w-0 truncate text-[0.9rem] text-ink-700">
                  {row.studentName ?? "Account no longer on file"}
                </span>

                <span className="text-[0.9rem] text-ink-700">
                  {row.status === "pending_slip_review" ? "-" : row.availableHours}
                </span>

                <span>
                  <Pill tone={row.status === "paid" ? "warn" : "neutral"}>
                    {STATUS_LABEL[row.status] ?? row.status}
                  </Pill>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-8 flex items-center gap-2 text-[0.8rem] text-ink-400">
        <CalendarClock className="size-4" /> A session is scheduled from a teacher&rsquo;s own
        declared availability, so no admin can double-book a teacher who is already busy at that time.
      </p>
    </>
  );
}
