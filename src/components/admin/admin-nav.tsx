"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Banknote,
  CalendarClock,
  Flag,
  Landmark,
  LayoutDashboard,
  MessagesSquare,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Video,
} from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The eight places an admin actually goes.
 *
 * Styled to match the site header rather than inventing a second nav
 * language: same weight, same pine active colour, same lemon underline. An
 * admin who has just come from the public site should not have to relearn
 * where they are.
 */

const LINKS = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/teachers", label: "Applications", icon: ShieldCheck },
  /* Lessons rather than Sessions in the label: Better Auth owns a table called
     `session`, and an admin reading "Sessions" beside a user list would
     reasonably expect sign-ins, not video calls. The route keeps the schema's
     own word; the label uses the reader's. */
  { href: "/admin/sessions", label: "Lessons", icon: Video },
  /* Payouts sits with the other teacher-facing operational screens, right
     after the lessons those payouts are earned from and before accounts
     moves into safety territory. */
  { href: "/admin/payouts", label: "Payouts", icon: Banknote },
  /* The other money-adjacent operational screen, right beside payouts. */
  { href: "/admin/payments/transfers", label: "Bank transfers", icon: Landmark },
  /* Accounts, then the two safety screens, then the pricing one: a report has
     a 48 hour clock on it and the price list does not, and a suspension is
     the one lever this screen has over an account already misbehaving in
     either of the two queues beside it. */
  { href: "/admin/users", label: "Accounts", icon: Users },
  { href: "/admin/reports", label: "Reports", icon: Flag },
  { href: "/admin/conversations", label: "Conversations", icon: MessagesSquare },
  { href: "/admin/subjects", label: "Subjects & pricing", icon: SlidersHorizontal },
  /* S11: the other pivot-era screen, beside Subjects & pricing, matching the
     "beside the related operational screen" convention Bank transfers set
     in S10. */
  { href: "/admin/orders", label: "Orders", icon: CalendarClock },
];

export function AdminNav() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Admin sections"
      className="no-scrollbar -mb-px flex items-center gap-6 overflow-x-auto sm:gap-8"
    >
      {LINKS.map(({ href, label, icon: Icon }) => {
        /* The dashboard lives at the root of the section, so it only counts
           as active on an exact match. Otherwise it would light up on every
           page underneath it. */
        const active = href === "/admin" ? pathname === "/admin" : pathname.startsWith(href);

        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "relative flex shrink-0 items-center gap-2 py-4 text-[0.9rem] font-semibold whitespace-nowrap transition-colors duration-200",
              active ? "text-pine-800" : "text-ink-500 hover:text-ink-900",
            )}
          >
            <Icon className="size-4" />
            {label}
            {active ? (
              <span className="absolute inset-x-0 -bottom-px h-[3px] bg-accent-400" />
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}
