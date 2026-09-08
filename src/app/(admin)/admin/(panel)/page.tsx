import type { Metadata } from "next";
import Link from "next/link";
import {
  BadgeCheck,
  CalendarCheck,
  CalendarClock,
  Flag,
  Inbox,
  Sparkles,
  Users,
} from "lucide-react";
import { Empty, Panel, Pill } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import { upcomingOrderSessionsCount } from "@/lib/admin-scheduling-queries";
import { requireAdmin } from "@/lib/admin-session";
import { reportCounts } from "@/lib/chat/admin-queries";
import { formatMinor, payoutDashboardCounts, revenueByCurrency } from "@/lib/payouts";
import { adminCounts, expiringDocuments } from "@/lib/teacher-queries";
import { documentSpec } from "@/lib/teachers";

/**
 * What is waiting on an admin, in one screen.
 *
 * Started as four counts and one list; S7 adds three more counts (upcoming
 * sessions, and one payout-health number) and a second panel (revenue by
 * currency), because the marketplace now moves money in four currencies and
 * schedules classes ahead of when anyone has paid for them. Every tile and
 * every row is still a link to the place the work is done. A dashboard that
 * only reports is a dashboard nobody opens.
 */

export const metadata: Metadata = { title: "Dashboard" };

/* Every column of the expiry table, so the header and the rows cannot drift. */
const COLUMNS = "sm:grid-cols-[minmax(0,1.1fr)_minmax(0,1.3fr)_170px_120px]";

/* Every column of the revenue table, matching the expiry table's convention. */
const REVENUE_COLUMNS = "sm:grid-cols-[minmax(0,0.7fr)_minmax(0,0.9fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1fr)]";

export default async function AdminDashboardPage() {
  /* admin-session's `requireAdmin`, not the deleted public one: an administrator
     is a row in admin_users now, never a flag on a public account. Repeated from
     the layout because a page rendered on its own must still refuse. */
  await requireAdmin("/admin");

  const [counts, expiring, reports, upcomingSessions, payoutCounts, revenue] = await Promise.all([
    adminCounts(),
    expiringDocuments(90),
    reportCounts(),
    upcomingOrderSessionsCount(),
    payoutDashboardCounts(),
    revenueByCurrency(),
  ]);

  /* Read once, here, rather than inside the map: "today" has to mean the same
     day for every row, and the React Compiler will not have a new Date() in
     the middle of a render. Both sides are plain YYYY-MM-DD, which compares
     correctly as text. */
  const today = new Date().toISOString().slice(0, 10);

  const rows = expiring.map((doc) => ({
    id: doc.id,
    profileId: doc.profileId,
    displayName: doc.displayName,
    label: documentSpec(doc.kind).label,
    expiry: doc.expiresAt ? formatDay(doc.expiresAt) : "Not recorded",
    expired: Boolean(doc.expiresAt && doc.expiresAt < today),
  }));

  const stats = [
    {
      href: "/admin/teachers?status=submitted",
      icon: Inbox,
      value: counts.open,
      label: "Open applications",
      copy: "Submitted, under review, or waiting on the applicant.",
    },
    {
      href: "/admin/teachers?status=approved",
      icon: BadgeCheck,
      value: counts.approved,
      label: "Approved teachers",
      copy: "Live profiles students can find and book.",
    },
    {
      href: "/admin/teachers",
      icon: Sparkles,
      value: counts.mock,
      label: "Seeded profiles",
      copy: "Launch content. Delete these from the queue once real teachers land.",
    },
    {
      href: "#expiring",
      icon: CalendarClock,
      value: counts.expiring,
      label: "Documents expiring",
      copy: "Safety checks lapsing within 90 days, or already lapsed.",
    },
    {
      /* Straight to the overdue view when there is one, because that is what
         the sentence below is about and an admin clicking a number should land
         on the rows it counted. */
      href: reports.overdue > 0 ? "/admin/reports?overdue=1" : "/admin/reports",
      icon: Flag,
      value: reports.open,
      label: "Reports waiting",
      /* The overdue number is folded into the sentence rather than given its
         own tile. A report past its deadline is not a fifth kind of work, it is
         the same work having gone unattended, and the queue itself calls it
         out at the top of the screen. */
      copy:
        reports.overdue > 0
          ? `${reports.overdue} of them past a deadline we set ourselves.`
          : "Messages, lessons and profiles somebody has complained about.",
    },
    {
      href: "/admin/orders",
      icon: CalendarCheck,
      value: upcomingSessions,
      label: "Upcoming sessions",
      copy: "Order sessions booked and starting within the next 7 days.",
    },
    {
      /* The most actionable of the three payout counts, per the S7 brief: a
         draft or ready batch is visible on the payout screen itself the
         moment an admin opens it, but a teacher with no bank details on file
         is invisible until someone goes looking, and is the one thing that
         silently shrinks next week's batch rather than merely waiting in it. */
      href: "/admin/payouts",
      icon: Users,
      value: payoutCounts.teachersMissingDetails,
      label: "Missing payout details",
      copy: "Approved teachers a payout batch would have to skip over.",
    },
  ];

  return (
    <>
      {/* The page's own <h1>, and the section's only one now. Until S13 the
          admin layout put a hero band above every page carrying an <h1> of
          "Admin", so every page underneath started at <h2>; the new shell has a
          compact topbar instead, which is chrome rather than a heading. Left at
          <h2> this page would have no heading at all, and the <h2> a Panel
          renders for its own title would outrank the page it sits on. */}
      <h1 className="text-[clamp(1.5rem,3vw,2rem)]">What is waiting on you</h1>

      {/* Seven tiles now that S7 has added two, so the row steps 2 / 3 / 4
          rather than five wrapping to an almost-empty second row. */}
      <div className="mt-7 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
        {stats.map((stat, i) => (
          <Reveal key={stat.label} delay={i * 0.06} className="h-full">
            <Link
              href={stat.href}
              className="flex h-full flex-col rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] transition-all duration-400 ease-[cubic-bezier(.16,1,.3,1)] hover:-translate-y-1 hover:border-brand-400 hover:shadow-[var(--shadow-lift)]"
            >
              <span className="grid size-10 place-items-center rounded-xl bg-brand-50 text-brand-700">
                <stat.icon className="size-5" />
              </span>
              <span className="mt-5 text-[2rem] leading-none font-semibold tracking-[-0.03em] text-ink-900">
                {stat.value}
              </span>
              <span className="mt-2 text-[0.9375rem] font-semibold text-ink-900">{stat.label}</span>
              <span className="mt-1.5 text-[0.85rem] leading-relaxed text-ink-500">{stat.copy}</span>
            </Link>
          </Reveal>
        ))}
      </div>

      {/* scroll-mt-20 (80px), down from 28 (112px). The old number was cut to
          clear the public site's fixed header, which does not render in here;
          the panel's own sticky topbar is 64px, so this leaves the anchored
          panel clear of it with a little air. globals.css's site-wide
          html { scroll-padding-top } is not ours to change and stays as it is. */}
      <div id="expiring" className="mt-10 scroll-mt-20 lg:mt-14">
        <Panel title="Documents expiring within 90 days">
          <p className="text-[0.9rem] leading-relaxed text-ink-500">
            Anything already past its date is listed too. A lapsed police check is more urgent
            than one lapsing next month, not less.
          </p>

          {rows.length === 0 ? (
            <div className="mt-6">
              <Empty>Nothing lapses in the next 90 days.</Empty>
            </div>
          ) : (
            <div className="mt-6">
              <div
                className={`hidden border-b border-line pb-3 text-[0.8rem] font-semibold text-ink-700 sm:grid sm:gap-4 ${COLUMNS}`}
              >
                <span>Teacher</span>
                <span>Document</span>
                <span>Expires</span>
                <span>State</span>
              </div>

              <ul className="divide-y divide-line">
                {rows.map((row) => (
                  <li
                    key={row.id}
                    className={`grid gap-1.5 py-4 sm:items-center sm:gap-4 ${COLUMNS}`}
                  >
                    <Link
                      href={`/admin/teachers/${row.profileId}`}
                      className="text-[0.9375rem] font-semibold text-ink-900 underline-offset-4 transition-colors hover:text-brand-700 hover:underline"
                    >
                      {row.displayName}
                    </Link>
                    <span className="text-[0.9rem] text-ink-700">{row.label}</span>
                    <span className="text-[0.9rem] text-ink-700">{row.expiry}</span>
                    <span className="mt-1 sm:mt-0">
                      <Pill tone={row.expired ? "warn" : "neutral"}>
                        {row.expired ? "Expired" : "Due soon"}
                      </Pill>
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Panel>
      </div>

      <div className="mt-8">
        <Panel
          title="Revenue by currency"
          action={
            <Link
              href="/admin/payouts"
              className="text-[0.85rem] font-semibold text-brand-700 underline-offset-4 hover:underline"
            >
              Go to payouts
            </Link>
          }
        >
          <p className="text-[0.9rem] leading-relaxed text-ink-500">
            Lifetime booking revenue, one row per currency this platform has taken a payment in.
            Simulated and manual bookings are counted here on purpose, because this is what has
            been sold, not what a teacher is owed; the payout screen filters those out for its own
            arithmetic.
          </p>

          {revenue.length === 0 ? (
            <div className="mt-6">
              <Empty>No bookings have been paid for yet.</Empty>
            </div>
          ) : (
            <div className="mt-6">
              <div
                className={`hidden border-b border-line pb-3 text-[0.8rem] font-semibold text-ink-700 sm:grid sm:gap-4 ${REVENUE_COLUMNS}`}
              >
                <span>Currency</span>
                <span>Bookings</span>
                <span>Gross</span>
                <span>Commission</span>
                <span>Net to teachers</span>
              </div>

              <ul className="divide-y divide-line">
                {revenue.map((row) => (
                  <li
                    key={row.currency}
                    className={`grid gap-1.5 py-4 sm:items-center sm:gap-4 ${REVENUE_COLUMNS}`}
                  >
                    <span className="text-[0.9375rem] font-semibold text-ink-900">{row.currency}</span>
                    <span className="text-[0.9rem] text-ink-700">{row.bookingCount}</span>
                    <span className="text-[0.9rem] text-ink-700">
                      {formatMinor(row.grossMinor, row.currency)}
                    </span>
                    <span className="text-[0.9rem] text-ink-700">
                      {formatMinor(row.commissionMinor, row.currency)}
                    </span>
                    <span className="text-[0.9375rem] font-semibold text-ink-900">
                      {formatMinor(row.netMinor, row.currency)}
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

/** A date column, which Postgres hands back as plain YYYY-MM-DD text. */
function formatDay(iso: string) {
  const date = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return iso;

  /* Read in UTC, because the value carries no time and shifting it into a
     local zone would move some dates back by a day. */
  return date.toLocaleDateString("en-NZ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
}
