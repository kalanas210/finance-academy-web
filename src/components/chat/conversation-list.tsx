import Link from "next/link";
import { FileText } from "lucide-react";

import { UnreadBadge } from "@/components/chat/unread-badge";
import { Empty, Pill } from "@/components/ui/panel";
import type { ConversationListItem } from "@/lib/chat/queries";
import { cn } from "@/lib/utils";

/**
 * Every conversation this reader is in.
 *
 * ── Why the timestamps are relative and never a date ─────────────────────────
 *
 * A row has no time zone. A conversation is not a lesson: it has no booked
 * instant, so there is no stored zone to render it in, and the two candidates
 * left are both wrong. The server's zone would show a Sri Lankan student a New
 * Zealand date, and the browser's would need this to be a client component that
 * renders nothing until it hydrates.
 *
 * "3 hours ago" needs neither. It is the same sentence in every zone on earth,
 * it is what a person actually wants from a list index, and it can never
 * disagree with the lesson times inside the thread, which do carry a zone and
 * are rendered in it. The `datetime` attribute keeps the exact instant on the
 * element for anything that needs it.
 *
 * `now` is read once, at the top, for every row. Reading the clock inside the
 * map would let the first and last rows disagree, and the React Compiler will
 * not tolerate a `new Date()` in the middle of a render.
 */

export type ConversationListProps = {
  items: ConversationListItem[];
  /** "/account/messages" or "/teacher/messages". */
  hrefBase: string;
  viewer: "student" | "teacher";
  /** Shown inside <Empty> when items is empty. Must say what would fill it. */
  empty: string;
};

export function ConversationList({ items, hrefBase, viewer, empty }: ConversationListProps) {
  if (items.length === 0) return <Empty>{empty}</Empty>;

  /* One clock reading for every row on the page. Reading it inside the map
     would let the first row and the last row disagree about what "now" is, and
     the React Compiler will not tolerate a clock read in the middle of a
     render. This is a server component, so the reading never reaches a browser
     and there is nothing to hydrate against. */
  const now = new Date().getTime();

  return (
    <ul className="divide-y divide-line">
      {items.map((item) => {
        const unread = item.unread > 0;

        return (
          <li key={item.id}>
            <Link
              href={`${hrefBase}/${item.id}`}
              className="group flex flex-wrap gap-x-6 gap-y-2 py-5 first:pt-0"
            >
              <div className="min-w-0 grow">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                  <span
                    className={cn(
                      "text-[1rem] text-ink-900 transition-colors group-hover:text-brand-700",
                      unread ? "font-semibold" : "font-medium",
                    )}
                  >
                    {item.otherName}
                  </span>
                  <UnreadBadge count={item.unread} />
                  {item.hasOpenOffer ? (
                    <Pill tone="warn">
                      <FileText className="size-3.5" />
                      {viewer === "student" ? "Plan waiting for you" : "Offer sent"}
                    </Pill>
                  ) : null}
                </div>

                <p
                  className={cn(
                    "mt-1.5 line-clamp-2 text-[0.875rem] leading-relaxed",
                    unread ? "text-ink-700" : "text-ink-500",
                  )}
                >
                  {item.lastMessagePreview ||
                    (item.source === "custom_request"
                      ? "A request for a custom plan. Nothing said yet."
                      : "Nothing said yet. Say hello.")}
                </p>

                {item.hasOpenOffer && item.openOfferExpiresAt ? (
                  <p className="mt-1 text-[0.78rem] text-ink-400">
                    {expiryLabel(item.openOfferExpiresAt, now)}
                  </p>
                ) : null}
              </div>

              <div className="flex shrink-0 items-start">
                {item.lastMessageAt ? (
                  <time
                    dateTime={item.lastMessageAt}
                    className="text-[0.78rem] whitespace-nowrap text-ink-400"
                  >
                    {relativeLabel(item.lastMessageAt, now)}
                  </time>
                ) : null}
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/* ── Time in words ───────────────────────────────────────────────────────── */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** "Just now", "12 minutes ago", "Yesterday", "3 weeks ago". */
function relativeLabel(iso: string, now: number): string {
  const then = Date.parse(iso);
  if (!Number.isFinite(then)) return "";

  /* A clock that is a little ahead of the server should read as "just now"
     rather than as a message from the future. */
  const gap = Math.max(0, now - then);

  if (gap < 45 * 1000) return "Just now";
  if (gap < HOUR) return plural(Math.round(gap / MINUTE), "minute");
  if (gap < DAY) return plural(Math.round(gap / HOUR), "hour");
  if (gap < 2 * DAY) return "Yesterday";
  if (gap < WEEK) return plural(Math.round(gap / DAY), "day");
  if (gap < 5 * WEEK) return plural(Math.round(gap / WEEK), "week");
  if (gap < 365 * DAY) return plural(Math.round(gap / (30 * DAY)), "month");
  return plural(Math.round(gap / (365 * DAY)), "year");
}

/** "Expires in 3 days", or the plain fact that it has run out. */
function expiryLabel(iso: string, now: number): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return "";

  const left = at - now;
  if (left <= 0) return "This offer has run out.";
  if (left < HOUR) return `Expires in ${Math.max(1, Math.round(left / MINUTE))} minutes.`;
  if (left < DAY) return `Expires in ${Math.round(left / HOUR)} hours.`;
  return `Expires in ${Math.max(1, Math.round(left / DAY))} days.`;
}

function plural(count: number, unit: string): string {
  const n = Math.max(1, count);
  return `${n} ${unit}${n === 1 ? "" : "s"} ago`;
}
