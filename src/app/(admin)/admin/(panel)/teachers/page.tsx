import type { Metadata } from "next";
import Link from "next/link";
import { Trash2 } from "lucide-react";
import { StatusPill } from "@/components/teachers/status-pill";
import { Button } from "@/components/ui/button";
import { Empty, Pill } from "@/components/ui/panel";
import { requireAdmin } from "@/lib/admin-session";
import { pendingAchievementCounts } from "@/lib/teacher-achievements-queries";
import { deleteMockTeacherAction } from "@/lib/teacher-actions";
import { applicationQueue } from "@/lib/teacher-queries";
import { countryLabel, type TeacherStatus } from "@/lib/teachers";
import { cn } from "@/lib/utils";

/**
 * The queue.
 *
 * One row per application, newest submission first, and nothing on the row
 * that is not a reason to open it. The filter is a set of links rather than a
 * control, so a reviewer can bookmark "everything waiting on me" and share it.
 */

export const metadata: Metadata = { title: "Applications" };

const FILTERS: { value: TeacherStatus | null; label: string }[] = [
  { value: null, label: "All" },
  { value: "submitted", label: "Submitted" },
  { value: "under_review", label: "Under review" },
  { value: "needs_info", label: "Needs info" },
  { value: "approved", label: "Approved" },
  { value: "rejected", label: "Not approved" },
];

export default async function AdminTeacherQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  /* admin-session's `requireAdmin`, not the deleted public one: an administrator
     is a row in admin_users now, never a flag on a public account. Repeated from
     the layout because a page rendered on its own must still refuse. */
  await requireAdmin("/admin");

  const { status } = await searchParams;

  /* Anything not on the list reads as "no filter". A hand-typed status must
     not reach the query, and it must not blank the page either. */
  const active = FILTERS.find((f) => f.value !== null && f.value === status)?.value ?? null;
  const [rows, pendingAchievements] = await Promise.all([
    applicationQueue(active ?? undefined),
    pendingAchievementCounts(),
  ]);
  const achievementCounts = new Map(
    pendingAchievements.map((item) => [item.teacherProfileId, item.count]),
  );

  return (
    <>
      {/* The page's own <h1>: the S13 shell's topbar replaced the hero band
          that used to carry the section's only one, above every page. */}
      <h1 className="text-[clamp(1.5rem,3vw,2rem)]">Teacher applications</h1>

      <div className="mt-7 flex flex-wrap gap-2">
        {FILTERS.map((filter) => {
          const selected = filter.value === active;
          return (
            <Link
              key={filter.label}
              href={filter.value ? `/admin/teachers?status=${filter.value}` : "/admin/teachers"}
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
        {rows.length === 1 ? "1 application" : `${rows.length} applications`}
        {active ? " in this view." : ". Drafts stay private until an applicant sends them."}
      </p>

      {rows.length === 0 ? (
        <div className="mt-6">
          <Empty>Nothing here yet. Applications appear the moment a teacher submits one.</Empty>
        </div>
      ) : (
        <ul className="mt-6 grid gap-4">
          {rows.map((row) => (
            <li
              key={row.id}
              className="rounded-2xl border border-line bg-white p-5 shadow-[var(--shadow-card)] transition-all duration-400 ease-[cubic-bezier(.16,1,.3,1)] hover:border-brand-400 hover:shadow-[var(--shadow-lift)] sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
                <Link href={`/admin/teachers/${row.id}`} className="min-w-0 flex-1">
                  <span className="block text-[1.15rem] font-semibold text-ink-900">
                    {row.displayName}
                  </span>
                  <span className="mt-1.5 block truncate text-[0.9rem] text-ink-500">
                    {row.email ?? "No email on the account"}
                  </span>
                  <span className="mt-1 block text-[0.8rem] text-ink-400">
                    {countryLabel(row.country)}
                    {row.submittedAt ? ` · Submitted ${formatDay(row.submittedAt)}` : " · Not sent yet"}
                  </span>
                </Link>

                <div className="flex flex-wrap items-center gap-2.5">
                  <StatusPill status={row.status} />
                  {(achievementCounts.get(row.id) ?? 0) > 0 ? (
                    <Pill tone="warn">
                      {achievementCounts.get(row.id)}{" "}
                      {achievementCounts.get(row.id) === 1 ? "achievement" : "achievements"} pending
                    </Pill>
                  ) : null}
                  {row.isMock ? <Pill tone="muted">Seeded</Pill> : null}
                </div>
              </div>

              {/* Outside the row's link on purpose: a form nested inside an
                  anchor is invalid, and browsers recover from it in their own
                  incompatible ways. */}
              {row.isMock ? (
                <form
                  action={deleteMockTeacherAction}
                  className="mt-4 flex flex-wrap items-center gap-3 border-t border-line pt-4"
                >
                  <input type="hidden" name="profileId" value={row.id} />
                  <p className="flex-1 text-[0.8rem] text-ink-400">
                    Seeded launch content. Removing it deletes the profile and its files.
                  </p>
                  <Button type="submit" variant="outline" size="sm">
                    <Trash2 className="size-4" /> Delete
                  </Button>
                </form>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function formatDay(value: Date) {
  return value.toLocaleDateString("en-NZ", { day: "numeric", month: "long", year: "numeric" });
}
