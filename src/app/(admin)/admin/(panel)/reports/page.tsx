import type { Metadata } from "next";
import Link from "next/link";
import { Clock3, Flag, Hourglass } from "lucide-react";

import { ReportStatePill } from "@/components/admin/report-state-pill";
import { Empty, Notice, Pill } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import { requireAdmin } from "@/lib/admin-session";
import { reportCounts, reportQueue, type ReportRow } from "@/lib/chat/admin-queries";
import {
  notifyDeadline,
  REPORT_NOTIFY_WITHIN_HOURS,
  REPORT_RESPONSE_WINDOW_HOURS,
  REPORT_STATE_LABELS,
  REPORT_TARGET_LABELS,
  reportReasonLabel,
  type ReportState,
} from "@/lib/reports";
import { cn } from "@/lib/utils";

/**
 * The report queue.
 *
 * This screen exists for one question that has a clock attached: what is about
 * to run out of time. So the queue reads oldest first, the opposite of every
 * other list in the admin panel, and every row carries the deadline that is
 * actually running against it rather than a generic "created" date.
 *
 * There are two clocks and they are not the same promise. A report that has
 * just arrived is running against the 48 hours we give ourselves to tell the
 * author. Once they have been told it is running against the 48 hours we give
 * them to answer. Showing one number for both would tell an admin the wrong
 * thing to do next, so each row says which of the two it is on.
 *
 * Every time on this page is UTC and says so. An admin could be anywhere, a
 * report has no zone of its own, and this is the one record a safeguarding
 * review will read back line by line.
 */

export const metadata: Metadata = { title: "Reports" };

/* Every column of the list, so the header and the rows cannot drift. */
const COLUMNS = "sm:grid-cols-[minmax(0,1.4fr)_minmax(0,1.1fr)_minmax(0,1fr)_150px]";

/**
 * The views, as chips.
 *
 * "Past a deadline" is not a state, and that is the point: an overdue report can
 * be sitting in `received` with nobody told, or in `author_notified` with the
 * reply window gone. The tile above counts both, so a view that counts one of
 * them would send an admin to an empty list while the work sat somewhere else.
 */
const FILTERS: { value: ReportState | null; label: string; overdue?: true }[] = [
  { value: null, label: "All" },
  { value: null, label: "Past a deadline", overdue: true },
  { value: "received", label: REPORT_STATE_LABELS.received },
  { value: "author_notified", label: REPORT_STATE_LABELS.author_notified },
  { value: "awaiting_response", label: REPORT_STATE_LABELS.awaiting_response },
  { value: "takedown", label: REPORT_STATE_LABELS.takedown },
  { value: "kept", label: REPORT_STATE_LABELS.kept },
  { value: "dismissed", label: REPORT_STATE_LABELS.dismissed },
];

/** The one place the overdue view's url is written, so nothing links elsewhere. */
const OVERDUE_HREF = "/admin/reports?overdue=1";

export default async function AdminReportsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; overdue?: string }>;
}) {
  /* Repeated from the layout on purpose. A page rendered on its own, or a
     layout that stops being reached, must still refuse. This `requireAdmin` is
     admin-session's, which reads the admin cookie against admin_users; the
     public session module's function of the same name is gone, and an import
     that drifts back to it would reopen the panel to any public account. */
  await requireAdmin("/admin");

  const { state, overdue } = await searchParams;

  const overdueOnly = overdue === "1";

  /* Anything not on the list reads as "no filter". A hand-typed state must not
     reach the query, and it must not blank the page either. */
  const active = overdueOnly
    ? null
    : (FILTERS.find((f) => f.value !== null && f.value === state)?.value ?? null);

  const [counts, rows] = await Promise.all([
    reportCounts(),
    reportQueue(active, overdueOnly),
  ]);

  /* Read once, here, rather than inside the map: "now" has to mean the same
     instant for every row, and the React Compiler will not have a new Date() in
     the middle of a render. */
  const now = new Date();

  const stats = [
    {
      href: "/admin/reports",
      icon: Flag,
      value: counts.open,
      label: "Reports waiting",
      copy: "Filed and not yet decided, at any stage of the workflow.",
    },
    {
      /* The overdue view, not `?state=received`. The count covers both clocks,
         and a report whose reply window has lapsed is `author_notified`, so the
         old link could show zero rows under a tile reading three. */
      href: OVERDUE_HREF,
      icon: Hourglass,
      value: counts.overdue,
      label: "Past a deadline",
      copy: `Either the ${REPORT_NOTIFY_WITHIN_HOURS} hours to tell the author, or the ${REPORT_RESPONSE_WINDOW_HOURS} they had to reply.`,
    },
    {
      href: "/admin/reports",
      icon: Clock3,
      value: counts.total,
      label: "Reports on file",
      copy: "Everything ever filed, open and closed. Nothing is deleted.",
    },
  ];

  return (
    <>
      {/* The page's own <h1>: the S13 shell's topbar replaced the hero band
          that used to carry the section's only one, above every page. */}
      <h1 className="text-[clamp(1.5rem,3vw,2rem)]">Reports</h1>
      <p className="mt-2 max-w-2xl text-[0.9rem] leading-relaxed text-ink-500">
        Somebody tells the author within {REPORT_NOTIFY_WITHIN_HOURS} hours, they get{" "}
        {REPORT_RESPONSE_WINDOW_HOURS} hours to answer, and then it is taken down or kept. Every
        step is stamped and recorded against the account that made it.
      </p>

      <div className="mt-7 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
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

      {/* On every view of the screen rather than only inside its own filter. A
          deadline nobody stumbles across is a deadline nobody meets. */}
      {counts.overdue > 0 ? (
        <div className="mt-6">
          <Notice tone="warn" icon={Hourglass} title="Something here is past its deadline">
            {counts.overdue === 1
              ? "One report has run past a deadline we set ourselves. "
              : `${counts.overdue} reports have run past a deadline we set ourselves. `}
            That is either somebody who has not been told their content was reported, or somebody
            whose time to answer has gone by without a decision being made.
          </Notice>
        </div>
      ) : null}

      <div className="mt-7 flex flex-wrap gap-2">
        {FILTERS.map((filter) => {
          const selected = filter.overdue
            ? overdueOnly
            : !overdueOnly && filter.value === active;
          return (
            <Link
              key={filter.label}
              href={
                filter.overdue
                  ? OVERDUE_HREF
                  : filter.value
                    ? `/admin/reports?state=${filter.value}`
                    : "/admin/reports"
              }
              aria-current={selected ? "page" : undefined}
              className={cn(
                "rounded-[6px] border px-4 py-2.5 text-[0.85rem] font-semibold transition-colors duration-200",
                selected
                  ? "border-accent-400 bg-accent-400 text-pine-950"
                  : "border-line-strong bg-white text-ink-700 hover:border-brand-400 hover:text-brand-700",
              )}
            >
              {filter.label}
            </Link>
          );
        })}
      </div>

      <p className="mt-5 text-[0.85rem] text-ink-400">
        {rows.length === 1 ? "1 report" : `${rows.length} reports`}
        {active || overdueOnly ? " in this view. " : ", oldest first. "}
        Times are shown in UTC.
      </p>

      {rows.length === 0 ? (
        <div className="mt-6">
          <Empty>
            {overdueOnly
              ? "Nothing is past a deadline. Every open report is still inside the time we gave ourselves or the time we gave them."
              : active
                ? "No reports are in this state."
                : "Nothing has been reported. A report arrives here the moment somebody uses the report control on a message or a lesson."}
          </Empty>
        </div>
      ) : (
        <div className="mt-6">
          <div
            className={`hidden border-b border-line pb-3 text-[0.8rem] font-semibold text-ink-700 sm:grid sm:gap-4 ${COLUMNS}`}
          >
            <span>What was reported</span>
            <span>Who</span>
            <span>Deadline</span>
            <span>State</span>
          </div>

          <ul className="divide-y divide-line">
            {rows.map((row) => {
              const deadline = deadlineFor(row, now);
              return (
                <li key={row.id} className={`grid gap-1.5 py-4 sm:gap-4 ${COLUMNS}`}>
                  <div className="min-w-0">
                    <Link
                      href={`/admin/reports/${row.id}`}
                      className="text-[0.9375rem] font-semibold text-ink-900 underline-offset-4 transition-colors hover:text-brand-700 hover:underline"
                    >
                      {REPORT_TARGET_LABELS[row.targetType]}: {reportReasonLabel(row.reason)}
                    </Link>
                    <span className="mt-1 block text-[0.8rem] text-ink-400">
                      Filed {formatDateTime(new Date(row.receivedAt))}
                    </span>
                  </div>

                  <span className="min-w-0 text-[0.9rem] text-ink-700">
                    <span className="block truncate">{row.targetName}</span>
                    <span className="mt-1 block truncate text-[0.85rem] text-ink-500">
                      reported by {row.reporterName}
                    </span>
                  </span>

                  <span className="text-[0.9rem] text-ink-700">
                    <span className="block">{deadline.label}</span>
                    {deadline.at ? (
                      <span className="mt-1 block text-[0.85rem] text-ink-500">
                        {formatDateTime(deadline.at)}
                      </span>
                    ) : null}
                  </span>

                  <span className="mt-1 flex flex-wrap items-center gap-2 sm:mt-0">
                    <ReportStatePill state={row.state} />
                    {row.overdue ? <Pill tone="warn">Late</Pill> : null}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </>
  );
}

/* ── Small helpers, local to this page ──────────────────────────────────── */

/**
 * Which clock this row is on, and when it runs out.
 *
 * The two working states are running against two different promises, and a
 * closed report is running against neither. Saying which one it is beats a bare
 * date that an admin has to work out the meaning of.
 */
function deadlineFor(row: ReportRow, now: Date): { label: string; at: Date | null } {
  if (row.state === "received") {
    const at = notifyDeadline(new Date(row.receivedAt));
    return { label: `Tell them ${relative(at, now)}`, at };
  }

  if (row.state === "author_notified" && row.responseDueAt) {
    const at = new Date(row.responseDueAt);
    return { label: `They reply ${relative(at, now)}`, at };
  }

  if (row.state === "author_notified") {
    /* A report told without a due date is a row written before this workflow
       existed, or by hand. Saying so beats printing a deadline that is not
       there. */
    return { label: "No reply deadline recorded", at: null };
  }

  if (row.state === "awaiting_response") {
    return { label: "Waiting on your decision", at: null };
  }

  return { label: "Closed", at: null };
}

/** "within 14 hours", "18 hours ago", "in 3 days". Coarse on purpose. */
function relative(at: Date, now: Date): string {
  const minutes = Math.round((at.getTime() - now.getTime()) / 60_000);
  const past = minutes < 0;
  const abs = Math.abs(minutes);

  const span =
    abs < 60
      ? `${abs} ${abs === 1 ? "minute" : "minutes"}`
      : abs < 60 * 48
        ? `${Math.round(abs / 60)} hours`
        : `${Math.round(abs / (60 * 24))} days`;

  return past ? `${span} ago` : `within ${span}`;
}

/**
 * A report timestamp, in UTC, and it says so.
 *
 * A report has no zone of its own: it records a moment, and the admin reading
 * it could be anywhere. Left unstated it would render on the server's clock,
 * which on the VPS is UTC and on a developer's machine is not. Three unlabelled
 * clocks in one column is how a safeguarding review ends up five and a half
 * hours out on the one record the whole workflow hangs on.
 */
function formatDateTime(value: Date) {
  return `${new Intl.DateTimeFormat("en-NZ", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(value)} UTC`;
}
