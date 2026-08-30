import type { Metadata } from "next";
import { Search } from "lucide-react";

import { SuspendControl } from "@/components/admin/suspend-control";
import { Field, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Empty, Pill } from "@/components/ui/panel";
import { REGIONS } from "@/lib/regions";
import { requireAdmin } from "@/lib/session";
import { searchUsers } from "@/lib/user-queries";

/**
 * Every account on the platform, and the one thing this screen can do to one:
 * suspend it, or lift a suspension.
 *
 * Deliberately thin, matching the brief's own instruction: this is a closer
 * session, not a new admin subsystem. A list, a search box, a reason field,
 * a button. Everything else about an account (its teacher application, its
 * bookings, its conversations) already has its own screen; this one exists
 * only because nothing else in the admin panel could set `user.status =
 * 'suspended'`, and the read-side gate has been checking for it since S1.
 */

export const metadata: Metadata = { title: "Accounts" };

const STATUS_TONE = { active: "ok", restricted: "neutral", suspended: "warn" } as const;
const STATUS_LABEL = { active: "Active", restricted: "Awaiting consent", suspended: "Suspended" } as const;

export default async function AdminUsersPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  await requireAdmin("/admin");

  const { q } = await searchParams;
  const query = (q ?? "").trim();

  const rows = await searchUsers({ q: query });

  return (
    <>
      <h2 className="text-[1.375rem] sm:text-[1.5rem]">Accounts</h2>
      <p className="mt-2 max-w-2xl text-[0.9rem] leading-relaxed text-ink-500">
        Every student and teacher account. A suspended account is refused at checkout, in chat and
        at the door of every lesson, until it is reactivated here.
      </p>

      {/* A GET form, matching /admin/conversations: the result is a url an
          admin can bookmark or hand to someone else. */}
      <form method="get" action="/admin/users" className="mt-7 flex flex-wrap items-end gap-3">
        <Field
          label="Search"
          htmlFor="q"
          hint="A name or an email address."
          className="min-w-[min(100%,26rem)] flex-1"
        >
          <TextInput id="q" name="q" type="search" defaultValue={query} placeholder="Name or email" />
        </Field>
        <Button type="submit" size="md" className="h-12">
          <Search className="size-4" /> Search
        </Button>
      </form>

      <p className="mt-5 text-[0.85rem] text-ink-400">
        {rows.length === 1 ? "1 account" : `${rows.length} accounts`}
        {query ? ` matching "${query}".` : ", newest first."}
      </p>

      {rows.length === 0 ? (
        <div className="mt-6">
          <Empty>
            {query ? "Nobody matches that search." : "No accounts yet."}
          </Empty>
        </div>
      ) : (
        <ul className="mt-6 grid gap-4">
          {rows.map((row) => (
            <li
              key={row.id}
              className="rounded-2xl border border-line bg-white p-5 shadow-[var(--shadow-card)] sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-[1.05rem] font-semibold text-ink-900">{row.name}</span>
                    <Pill tone={STATUS_TONE[row.status]}>{STATUS_LABEL[row.status]}</Pill>
                    {row.isAdmin ? <Pill tone="neutral">Admin</Pill> : null}
                    {row.isTeacher ? <Pill tone="neutral">Teacher</Pill> : null}
                  </div>
                  <p className="mt-1.5 text-[0.875rem] text-ink-500">{row.email}</p>
                  <p className="mt-1 text-[0.8rem] text-ink-400">
                    {REGIONS[row.region].label} · Joined {formatDay(row.createdAt)}
                  </p>
                  {row.status === "suspended" && row.suspendedReason ? (
                    <p className="mt-3 rounded-lg bg-canvas-2 px-3 py-2 text-[0.8125rem] text-ink-700">
                      <span className="font-semibold">Reason: </span>
                      {row.suspendedReason}
                      {row.suspendedAt ? ` (${formatDay(row.suspendedAt)})` : null}
                    </p>
                  ) : null}
                </div>

                {row.isAdmin ? (
                  <p className="text-[0.8rem] text-ink-400">Admin accounts are managed directly.</p>
                ) : (
                  <SuspendControl userId={row.id} suspended={row.status === "suspended"} />
                )}
              </div>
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
