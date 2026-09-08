import type { Metadata } from "next";
import Link from "next/link";
import { Search, ShieldAlert } from "lucide-react";

import { Field, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Empty, Notice, Pill } from "@/components/ui/panel";
import { requireAdmin } from "@/lib/admin-session";
import { searchConversations } from "@/lib/chat/admin-queries";
import { cn } from "@/lib/utils";

/**
 * Chat oversight: find a conversation, then read it.
 *
 * The search is a plain GET form and the "only held-back messages" filter is a
 * link, both on purpose and both for the same reason the applications queue
 * uses links: an admin who has found the thread a parent rang up about needs to
 * be able to send that url to somebody else, and a control that keeps its state
 * in React cannot be sent anywhere.
 *
 * What this screen does NOT do is show any message text. It says who is in a
 * thread, how much was said, and how much of it was held back. Reading it is a
 * second, deliberate click onto a page that records the fact you opened it.
 */

export const metadata: Metadata = { title: "Conversations" };

/* Every column of the list, so the header and the rows cannot drift. */
const COLUMNS = "sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1.1fr)_minmax(0,0.8fr)_minmax(0,0.9fr)]";

export default async function AdminConversationsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; blocked?: string }>;
}) {
  /* Repeated from the layout on purpose. A page rendered on its own, or a
     layout that stops being reached, must still refuse. This `requireAdmin` is
     admin-session's, which reads the admin cookie against admin_users; the
     public session module's function of the same name is gone, and an import
     that drifts back to it would reopen the panel to any public account. */
  await requireAdmin("/admin");

  const { q, blocked } = await searchParams;
  const query = (q ?? "").trim();
  const onlyBlocked = blocked === "1";

  const rows = await searchConversations({ q: query, onlyBlocked });

  const blockedHref = onlyBlocked
    ? query
      ? `/admin/conversations?q=${encodeURIComponent(query)}`
      : "/admin/conversations"
    : query
      ? `/admin/conversations?q=${encodeURIComponent(query)}&blocked=1`
      : "/admin/conversations?blocked=1";

  return (
    <>
      {/* The page's own <h1>: the S13 shell's topbar replaced the hero band
          that used to carry the section's only one, above every page. */}
      <h1 className="text-[clamp(1.5rem,3vw,2rem)]">Conversations</h1>
      <p className="mt-2 max-w-2xl text-[0.9rem] leading-relaxed text-ink-500">
        Every thread between a student and a teacher. Opening one is recorded against your account,
        and the privacy page tells students and parents that this is so.
      </p>

      {/* A GET form, so the result is a url. `method` is spelled out because a
          form with no method posts, and a POST here would need a Server Action
          to do a job a query string already does. */}
      <form method="get" action="/admin/conversations" className="mt-7 flex flex-wrap items-end gap-3">
        <Field
          label="Search"
          htmlFor="q"
          hint="A student's name or email, a teacher's name, or something said in the thread."
          className="min-w-[min(100%,26rem)] flex-1"
        >
          <TextInput
            id="q"
            name="q"
            type="search"
            defaultValue={query}
            placeholder="Name, email, or a phrase"
          />
        </Field>
        {onlyBlocked ? <input type="hidden" name="blocked" value="1" /> : null}
        <Button type="submit" size="md" className="h-12">
          <Search className="size-4" /> Search
        </Button>
      </form>

      <div className="mt-5 flex flex-wrap gap-2">
        <Link
          href={blockedHref}
          aria-current={onlyBlocked ? "page" : undefined}
          className={cn(
            "rounded-[6px] border px-4 py-2.5 text-[0.85rem] font-semibold transition-colors duration-200",
            onlyBlocked
              ? "border-accent-400 bg-accent-400 text-pine-950"
              : "border-line-strong bg-white text-ink-700 hover:border-brand-400 hover:text-brand-700",
          )}
        >
          {onlyBlocked ? "Showing only held-back threads" : "Only threads with held-back messages"}
        </Link>
      </div>

      {onlyBlocked ? (
        <div className="mt-6">
          <Notice tone="warn" icon={ShieldAlert} title="Threads where the filter stepped in">
            A held-back message was stored and never delivered: the person it was addressed to has
            never seen it. This view is how you check whether the filter was right, and whether
            somebody is trying repeatedly.
          </Notice>
        </div>
      ) : null}

      <p className="mt-5 text-[0.85rem] text-ink-400">
        {rows.length === 1 ? "1 conversation" : `${rows.length} conversations`}
        {query ? ` matching ${query}. ` : ". "}
        Times are shown in UTC.
      </p>

      {rows.length === 0 ? (
        <div className="mt-6">
          <Empty>
            {query
              ? "Nothing matches that. The search looks at student names and emails, teacher names, and the words inside messages, including the ones that were held back."
              : onlyBlocked
                ? "No message has been held back yet. That is the state to hope for."
                : "No conversations yet. One opens when an admin assigns a student a lesson."}
          </Empty>
        </div>
      ) : (
        <div className="mt-6">
          <div
            className={`hidden border-b border-line pb-3 text-[0.8rem] font-semibold text-ink-700 sm:grid sm:gap-4 ${COLUMNS}`}
          >
            <span>Student</span>
            <span>Teacher</span>
            <span>Messages</span>
            <span>Last delivered</span>
          </div>

          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={row.id} className={`grid gap-1.5 py-4 sm:items-center sm:gap-4 ${COLUMNS}`}>
                <div className="min-w-0">
                  <Link
                    href={`/admin/conversations/${row.id}`}
                    className="text-[0.9375rem] font-semibold text-ink-900 underline-offset-4 transition-colors hover:text-brand-700 hover:underline"
                  >
                    {row.studentName}
                  </Link>
                  <span className="mt-1 block text-[0.8rem] text-ink-400">
                    {row.source === "booking" ? "Opened by a booking" : "Opened by a custom request"}
                  </span>
                </div>

                <span className="min-w-0 truncate text-[0.9rem] text-ink-700">{row.teacherName}</span>

                <span className="flex flex-wrap items-center gap-2 text-[0.9rem] text-ink-700">
                  {row.messageCount === 1 ? "1 message" : `${row.messageCount} messages`}
                  {row.blockedCount > 0 ? (
                    <Pill tone="warn">
                      {row.blockedCount === 1 ? "1 held back" : `${row.blockedCount} held back`}
                    </Pill>
                  ) : null}
                </span>

                <span className="text-[0.9rem] text-ink-700">
                  {row.lastMessageAt ? (
                    formatDateTime(new Date(row.lastMessageAt))
                  ) : (
                    /* Null means nothing has ever been DELIVERED here. A thread
                       whose only traffic was held back lands in exactly this
                       state, and saying so plainly is more useful than an
                       empty cell. */
                    <span className="text-ink-400">Nothing delivered</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/* ── Small helpers, local to this page ──────────────────────────────────── */

/**
 * UTC, and it says so.
 *
 * A conversation has two people in it who can be in two countries, so there is
 * no one local reading of it. UTC is the same everywhere, and stating it beats
 * quietly using whichever zone this server happens to be set to.
 */
function formatDateTime(value: Date) {
  return `${new Intl.DateTimeFormat("en-NZ", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(value)} UTC`;
}
