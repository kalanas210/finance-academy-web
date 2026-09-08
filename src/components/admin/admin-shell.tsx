"use client";

import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Banknote,
  CalendarClock,
  Flag,
  Landmark,
  LayoutDashboard,
  LogOut,
  Menu,
  MessagesSquare,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  UserCog,
  Users,
  X,
} from "lucide-react";
import { adminLogoutAction } from "@/lib/admin-auth-actions";
import { LemonMark } from "@/components/ui/brand-icons";
import { cn } from "@/lib/utils";

/**
 * The panel's own chrome.
 *
 * Before S13 the admin section was a strip of tabs under the public site
 * header, on the public site's paper background, and it read as one more page
 * of the marketing site. It is not one more page: it is the room where teacher
 * identity documents are opened and children's conversations are read. A
 * standing dark rail down the side says that plainly, and it says it on every
 * screen without a sentence of copy.
 *
 * The vocabulary is still the site's own - pine for the rail, the lemon
 * accent-400 rule that the footer and the mobile drawer already use, warm paper
 * for the content. Nothing here is a second design system, and there is no
 * letter-spaced all-caps label anywhere in it, per the house guardrails.
 *
 * It is a client component for two reasons and no more: the active link has to
 * be worked out from usePathname, and the small-screen drawer has to open. The
 * pages it wraps stay server components.
 */

const LINKS = [
  { href: "/admin", label: "Dashboard", icon: LayoutDashboard },
  { href: "/admin/teachers", label: "Applications", icon: ShieldCheck },
  { href: "/admin/payouts", label: "Payouts", icon: Banknote },
  { href: "/admin/payments/transfers", label: "Bank transfers", icon: Landmark },
  { href: "/admin/users", label: "Accounts", icon: Users },
  { href: "/admin/reports", label: "Reports", icon: Flag },
  { href: "/admin/conversations", label: "Conversations", icon: MessagesSquare },
  { href: "/admin/subjects", label: "Subjects & pricing", icon: SlidersHorizontal },
  { href: "/admin/orders", label: "Orders", icon: CalendarClock },
  { href: "/admin/settings/google", label: "Google Calendar", icon: Settings },
  /* S13. Last, matching the convention every session since S10 has followed:
     new entries append rather than reorder what an admin already knows. */
  { href: "/admin/staff", label: "Administrators", icon: UserCog },
];

/**
 * The dashboard lives at the root of the section, so it only counts as active
 * on an exact match. Anything else would light it up on every page underneath.
 */
function isActive(pathname: string, href: string) {
  return href === "/admin" ? pathname === "/admin" : pathname.startsWith(href);
}

export function AdminShell({
  admin,
  children,
}: {
  admin: { name: string; email: string };
  children: ReactNode;
}) {
  const pathname = usePathname();
  const [drawerOpen, setDrawerOpen] = useState(false);

  /* Following a link inside the drawer has to close it, or the next page
     renders underneath a panel that is still covering it. That is done on the
     links themselves, via the same `onClose` the backdrop and the X use - see
     the nav in Rail below. It was an effect on [pathname] first, which this
     repo's eslint config rejects outright (react-hooks/set-state-in-effect,
     the React compiler rule), and the handler is the better answer anyway: an
     effect keyed on the path cannot fire when the link points at the page the
     reader is already on, which on a menu of ten links is a normal mis-tap and
     used to leave the drawer stuck open over an unchanged page. */

  useEffect(() => {
    if (!drawerOpen) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDrawerOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";

    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = "";
    };
  }, [drawerOpen]);

  const current = LINKS.find((link) => isActive(pathname, link.href));

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[264px_minmax(0,1fr)]">
      {/* The rail, standing on large screens and slid in on small ones. The
          same markup serves both so a link never exists in one and not the
          other. */}
      <Rail
        className="hidden lg:flex lg:sticky lg:top-0 lg:h-dvh"
        pathname={pathname}
        admin={admin}
      />

      {drawerOpen ? (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            aria-label="Close the menu"
            onClick={() => setDrawerOpen(false)}
            className="absolute inset-0 bg-pine-950/50"
          />
          <Rail
            className="absolute inset-y-0 left-0 flex w-[280px] max-w-[85vw]"
            pathname={pathname}
            admin={admin}
            onClose={() => setDrawerOpen(false)}
          />
        </div>
      ) : null}

      <div className="flex min-w-0 flex-col">
        <header className="sticky top-0 z-30 flex h-[64px] items-center gap-3 border-b border-line bg-white/95 px-5 backdrop-blur sm:px-8">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label="Open the menu"
            className="-ml-1 rounded-[6px] p-2 text-ink-700 transition-colors hover:bg-canvas-2 lg:hidden"
          >
            <Menu className="size-5" />
          </button>

          <p className="min-w-0 truncate text-[0.95rem] font-semibold text-ink-900">
            {current?.label ?? "Admin"}
          </p>

          <div className="ml-auto flex items-center gap-3">
            <span className="hidden text-[0.85rem] text-ink-500 sm:inline">{admin.email}</span>
            <form action={adminLogoutAction}>
              <button
                type="submit"
                className="flex items-center gap-2 rounded-[6px] border border-line px-3 py-2 text-[0.85rem] font-semibold text-ink-700 transition-colors hover:border-line-strong hover:text-ink-900"
              >
                <LogOut className="size-4" />
                Sign out
              </button>
            </form>
          </div>
        </header>

        <main id="admin-main" className="min-w-0 flex-1 px-5 py-8 sm:px-8 lg:py-12">
          <div className="mx-auto w-full max-w-[1280px]">{children}</div>
        </main>
      </div>
    </div>
  );
}

function Rail({
  className,
  pathname,
  admin,
  onClose,
}: {
  className?: string;
  pathname: string;
  admin: { name: string; email: string };
  onClose?: () => void;
}) {
  return (
    <div
      className={cn(
        "z-50 flex-col border-r-[3px] border-r-accent-400 bg-shell-2 pb-6",
        className,
      )}
    >
      <div className="flex items-center gap-3 px-5 pb-6 pt-6">
        <LemonMark className="size-8 shrink-0" />
        <div className="min-w-0">
          <p className="truncate text-[0.95rem] font-semibold text-white">Lemon Learning</p>
          <p className="truncate text-[0.8rem] text-white/60">Administration</p>
        </div>

        {onClose ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close the menu"
            className="ml-auto rounded-[6px] p-2 text-white/70 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="size-5" />
          </button>
        ) : null}
      </div>

      <nav aria-label="Admin sections" className="flex-1 overflow-y-auto px-3">
        <ul className="grid gap-0.5">
          {LINKS.map(({ href, label, icon: Icon }) => {
            const active = isActive(pathname, href);

            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={active ? "page" : undefined}
                  /* Undefined on the standing rail, where there is nothing to
                     close and a click should only navigate; set on the drawer
                     copy, which is the whole reason `onClose` is threaded in
                     here rather than being the backdrop's private business. */
                  onClick={onClose}
                  className={cn(
                    "flex items-center gap-3 rounded-[6px] px-3 py-2.5 text-[0.9rem] font-semibold transition-colors duration-200",
                    active
                      ? "bg-white/10 text-white"
                      : "text-white/70 hover:bg-white/5 hover:text-white",
                  )}
                >
                  <Icon className={cn("size-4 shrink-0", active ? "text-accent-300" : "")} />
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div className="mt-6 border-t border-white/10 px-5 pt-5">
        <p className="truncate text-[0.85rem] font-semibold text-white/90">{admin.name}</p>
        <p className="truncate text-[0.78rem] text-white/55">{admin.email}</p>
      </div>
    </div>
  );
}
