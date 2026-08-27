"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BookOpen, CalendarDays, Clock3, LayoutDashboard, UserRound } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The five places a teacher goes.
 *
 * A plain underline rather than the shared `layoutId` the site header uses:
 * two motion elements answering to the same id would hand the header's marker
 * to this bar the moment both are on screen, which is exactly what happens on
 * every page under /teacher.
 *
 * The order follows the order a teacher does things: who you are, what you
 * teach, when you teach it, and who has booked you.
 */

const LINKS = [
  { href: "/teacher", label: "Overview", icon: LayoutDashboard },
  { href: "/teacher/profile", label: "Your profile", icon: UserRound },
  { href: "/teacher/gigs", label: "Your lessons", icon: BookOpen },
  { href: "/teacher/availability", label: "Your availability", icon: Clock3 },
  { href: "/teacher/bookings", label: "Your schedule", icon: CalendarDays },
] as const;

export function TeacherNav({ className }: { className?: string }) {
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
            {active ? (
              <span aria-hidden className="absolute inset-x-0 bottom-0 h-[3px] bg-accent-400" />
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
