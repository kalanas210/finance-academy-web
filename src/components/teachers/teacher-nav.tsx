"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  CalendarDays,
  Clock3,
  LayoutDashboard,
  MessageSquare,
  Receipt,
  UserRound,
  Wallet,
} from "lucide-react";
import { UnreadBadge } from "@/components/chat/unread-badge";
import { cn } from "@/lib/utils";

/**
 * The seven places a teacher goes.
 *
 * A plain underline rather than the shared `layoutId` the site header uses:
 * two motion elements answering to the same id would hand the header's marker
 * to this bar the moment both are on screen, which is exactly what happens on
 * every page under /teacher.
 *
 * The order follows the order a teacher does things: who you are, what you
 * teach, when you teach it, who has booked you, what that has earned them, and
 * who is talking to you. Earnings sits after the schedule and before messages
 * on purpose: it is what the schedule turns into once a lesson is paid for.
 *
 * "Your orders" (S11) sits right beside "Your schedule": an admin-scheduled
 * order session is a different table from a `bookings` row, but from a
 * teacher's own point of view it is still "the other place my lessons come
 * from", so it belongs next to the schedule link rather than off on its own.
 */

const LINKS = [
  { href: "/teacher", label: "Overview", icon: LayoutDashboard },
  { href: "/teacher/profile", label: "Your profile", icon: UserRound },
  { href: "/teacher/availability", label: "Your availability", icon: Clock3 },
  { href: "/teacher/bookings", label: "Your schedule", icon: CalendarDays },
  { href: "/teacher/orders", label: "Your orders", icon: Receipt },
  { href: "/teacher/earnings", label: "Earnings", icon: Wallet },
  { href: "/teacher/messages", label: "Messages", icon: MessageSquare },
] as const;

export function TeacherNav({
  className,
  unread = 0,
}: {
  className?: string;
  /**
   * Unread messages across every conversation, counted by the layout.
   *
   * Passed in rather than fetched here: this is a client component, and a badge
   * that arrived after hydration would flash onto the bar a moment after the
   * page settled. The layout already runs on every teacher route, so the count
   * is server-rendered with the rest of the nav.
   */
  unread?: number;
}) {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Teaching"
      className={cn("flex flex-wrap items-center gap-x-7 gap-y-0 sm:gap-x-9", className)}
    >
      {LINKS.map(({ href, label, icon: Icon }) => {
        /* The overview sits at the root of the section, so it has to match
           exactly or it would light up on every child route. */
        const active = href === "/teacher" ? pathname === "/teacher" : pathname.startsWith(href);

        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex items-center gap-2 pb-4 pt-3 text-[0.9rem] font-semibold transition-colors duration-200",
              active ? "text-pine-800" : "text-ink-500 hover:text-ink-900",
            )}
          >
            <Icon className="size-4" />
            {label}
            {href === "/teacher/messages" ? <UnreadBadge count={unread} /> : null}
            {active ? (
              <span aria-hidden className="absolute inset-x-0 bottom-0 h-[3px] bg-accent-400" />
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
