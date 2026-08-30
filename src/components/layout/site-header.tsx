"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Mail, Menu, Phone, UserRound, X } from "lucide-react";
import { accountNav, nav, site, teachersNav, teachNav } from "@/lib/site";
import { cn } from "@/lib/utils";
import { LemonMark } from "@/components/ui/brand-icons";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { RegionChoices, RegionSwitcher } from "@/components/regions/region-switcher";

/**
 * The areas where somebody is certainly signed in.
 *
 * The header is a client component and the session cookie is httpOnly, so it
 * physically cannot tell whether anybody is signed in. Asking the unread
 * endpoint on a marketing page would therefore be one request per visit that
 * always answers 401, on the busiest pages on the site. Making the header
 * server-aware instead is not an option either: `cookies()` in the root layout
 * de-optimises every route beneath it, which is the S2 locked rule.
 */
const SIGNED_IN_PREFIXES = ["/account", "/teacher", "/lessons", "/admin"];

/**
 * A dot on the account link when messages are waiting.
 *
 * A dot and not a count: the desktop bar hides the account label itself below
 * 1280, so there is nowhere to put a number, and the number is on the account
 * page and in the teaching nav where it can be read properly. Signed out, or on
 * any refusal at all, this answers false and the header looks exactly as it did
 * before S6.
 *
 * It re-reads on navigation and when the tab comes back into view rather than
 * on a timer. Those are the two moments a reader could have gained a message
 * without this tab knowing, and a poll on every signed-in page would cost more
 * than a dot is worth.
 */
function useUnreadDot(pathname: string): boolean {
  const [unread, setUnread] = useState(0);
  const inApp = SIGNED_IN_PREFIXES.some((prefix) => pathname.startsWith(prefix));

  useEffect(() => {
    /* Nothing to ask and nothing to clear: the return value below already
       reads false outside the signed-in areas, so a marketing page never
       renders a dot even if a count is still sitting in state from before. */
    if (!inApp) return;

    let cancelled = false;

    const read = async () => {
      try {
        const response = await fetch("/api/chat/unread", { cache: "no-store" });
        if (!response.ok) {
          if (!cancelled) setUnread(0);
          return;
        }
        const data = (await response.json()) as { total?: number };
        if (!cancelled) setUnread(typeof data.total === "number" ? data.total : 0);
      } catch {
        if (!cancelled) setUnread(0);
      }
    };

    void read();

    const onVisible = () => {
      if (!document.hidden) void read();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [inApp, pathname]);

  return inApp && unread > 0;
}

export function SiteHeader() {
  const pathname = usePathname();
  const hasUnread = useUnreadDot(pathname);
  const [open, setOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const [hidden, setHidden] = useState(false);
  const lastY = useRef(0);

  /* The bar retracts while the reader scrolls down so a section can fill the
     viewport, and comes straight back on any upward scroll. */
  useEffect(() => {
    const onScroll = () => {
      const y = window.scrollY;
      setScrolled(y > 24);
      if (y > 200 && y > lastY.current + 6) setHidden(true);
      else if (y < lastY.current - 6 || y < 200) setHidden(false);
      lastY.current = y;
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  // Navigating closes the drawer. Adjusting during render is the sanctioned
  // pattern for resetting state when a prop changes, with no extra render pass.
  const [lastPath, setLastPath] = useState(pathname);
  if (lastPath !== pathname) {
    setLastPath(pathname);
    if (open) setOpen(false);
  }

  /* Past the desktop breakpoint the drawer is display:none, which on its own would strand the
     body scroll lock and leave the page frozen after a rotation. Closing it
     explicitly keeps the two in step. */
  useEffect(() => {
    if (!open) return;
    const mq = window.matchMedia("(min-width: 1200px)");
    const sync = () => {
      if (mq.matches) setOpen(false);
    };
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [open]);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <>
      <header
        className={cn(
          "fixed inset-x-0 top-0 z-50 border-t-[3px] border-t-accent-400 bg-[#fffdf6] transition-[transform,box-shadow] duration-300 ease-[cubic-bezier(.16,1,.3,1)]",
          hidden && !open ? "-translate-y-full" : "translate-y-0",
          scrolled && "shadow-[var(--shadow-card)]",
        )}
      >
        {/* Main bar */}
        <div className="border-b border-line">
          <div className="container-site flex h-[68px] items-center justify-between gap-4 lg:h-[76px] min-[1200px]:gap-5 xl:gap-6">
            <Brand />

            <nav className="hidden items-center gap-5 min-[1200px]:flex xl:gap-6">
              {nav.map((item) => {
                const active =
                  item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "relative py-2 text-[0.9rem] font-semibold transition-colors duration-200",
                      active ? "text-pine-800" : "text-ink-500 hover:text-ink-900",
                    )}
                  >
                    {item.label}
                    {active ? (
                      <motion.span
                        layoutId="nav-active"
                        className="absolute inset-x-0 -bottom-[3px] h-[3px] bg-accent-400"
                        transition={{ type: "spring", stiffness: 380, damping: 32 }}
                      />
                    ) : null}
                  </Link>
                );
              })}
            </nav>

            <div className="flex items-center gap-3">
              <RegionSwitcher className="hidden min-[1200px]:block" />

              {/* The app entry, kept visually quieter than the booking CTA so
                  the primary action on the page stays the primary action. */}
              <Link
                href={accountNav.href}
                className={cn(
                  "relative hidden items-center gap-2 py-2 text-[0.9rem] font-semibold transition-colors duration-200 min-[1200px]:flex",
                  pathname.startsWith(accountNav.href)
                    ? "text-pine-800"
                    : "text-ink-500 hover:text-ink-900",
                )}
              >
                <UserRound className="size-[1.05rem]" />
                <span className="sr-only xl:not-sr-only">{accountNav.label}</span>
                {hasUnread ? (
                  <>
                    <span
                      aria-hidden
                      className="absolute -top-0.5 left-[0.7rem] size-2 rounded-full bg-accent-400"
                    />
                    <span className="sr-only">You have unread messages</span>
                  </>
                ) : null}
              </Link>

              <ButtonLink href="/teachers" size="sm" className="hidden sm:inline-flex">
                Book a Session <Arrow />
              </ButtonLink>

              <button
                type="button"
                onClick={() => setOpen(true)}
                aria-label="Open menu"
                className="grid size-11 shrink-0 place-items-center border border-line-strong text-ink-800 transition-colors hover:bg-canvas-2 min-[1200px]:hidden"
              >
                <Menu className="size-5" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Mobile and tablet drawer */}
      <AnimatePresence>
        {open ? (
          <>
            <motion.button
              type="button"
              aria-label="Close menu"
              className="fixed inset-0 z-[60] bg-pine-950/45 min-[1200px]:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setOpen(false)}
            />
            <motion.aside
              className="fixed right-0 top-0 z-[61] flex h-dvh w-[min(400px,88vw)] flex-col overflow-y-auto overscroll-contain drawer-tight border-l-[3px] border-l-accent-400 bg-[#fffdf6] pb-8 pl-6 pr-[max(1.5rem,env(safe-area-inset-right))] pt-6 sm:pl-7 min-[1200px]:hidden"
              initial={{ x: "100%" }}
              animate={{ x: 0 }}
              exit={{ x: "100%" }}
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            >
              <div className="flex items-center justify-between">
                <Brand />
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close menu"
                  className="grid size-11 place-items-center border border-line-strong text-ink-800 transition-colors hover:bg-canvas-2"
                >
                  <X className="size-5" />
                </button>
              </div>

              <nav className="mt-9 flex flex-col">
                {nav.map((item, i) => {
                  const active =
                    item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      className={cn(
                        "flex items-center justify-between border-b border-line py-4 text-lg font-semibold transition-colors",
                        active ? "text-pine-700" : "text-ink-800 hover:text-ink-900",
                      )}
                    >
                      {item.label}
                      <span className="text-[0.65rem] font-bold tracking-[0.2em] text-ink-300">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                    </Link>
                  );
                })}

                {/* The drawer has the room the desktop bar does not, so the
                    teacher directory and the recruiting page both live here. */}
                {[teachersNav, teachNav].map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "flex items-center justify-between border-b border-line py-4 text-lg font-semibold transition-colors",
                      pathname.startsWith(item.href)
                        ? "text-pine-700"
                        : "text-ink-800 hover:text-ink-900",
                    )}
                  >
                    {item.label}
                  </Link>
                ))}

                <Link
                  href={accountNav.href}
                  className={cn(
                    "flex items-center justify-between border-b border-line py-4 text-lg font-semibold transition-colors",
                    pathname.startsWith(accountNav.href)
                      ? "text-pine-700"
                      : "text-ink-800 hover:text-ink-900",
                  )}
                >
                  {accountNav.label}
                  {/* The drawer is the ONLY nav below 1200px, so the dot has to
                      be here too or the signal is invisible to most of the
                      people on this site. */}
                  <span className="flex items-center gap-2.5">
                    {hasUnread ? (
                      <>
                        <span aria-hidden className="size-2 rounded-full bg-accent-400" />
                        <span className="sr-only">You have unread messages</span>
                      </>
                    ) : null}
                    <UserRound className="size-[1.15rem] text-ink-300" />
                  </span>
                </Link>
              </nav>

              <div className="mt-8 flex flex-col gap-3">
                <ButtonLink href="/teachers" size="lg" className="w-full justify-between">
                  Book a Session <Arrow />
                </ButtonLink>
                <ButtonLink
                  href="/contact"
                  variant="outline"
                  size="lg"
                  className="w-full justify-between"
                >
                  Contact Jayanath <Arrow />
                </ButtonLink>
              </div>

              <div className="mt-8 border-t border-line pt-6">
                <RegionChoices onPick={() => setOpen(false)} />
              </div>

              <div className="drawer-foot mt-auto space-y-3 pt-10 text-sm text-ink-500">
                <a href={`mailto:${site.email}`} className="flex items-center gap-3 hover:text-ink-900">
                  <Mail className="size-4 text-brand-600" /> {site.email}
                </a>
                <a
                  href={`tel:${site.phone.replace(/\s/g, "")}`}
                  className="flex items-center gap-3 hover:text-ink-900"
                >
                  <Phone className="size-4 text-brand-600" /> {site.phone}
                </a>
              </div>
            </motion.aside>
          </>
        ) : null}
      </AnimatePresence>
    </>
  );
}

function Brand() {
  return (
    <Link href="/" className="flex shrink-0 items-center gap-3">
      <LemonMark className="size-9 shrink-0" />
      <span className="flex flex-col leading-none">
        <span className="text-[1.25rem] font-semibold tracking-[-0.03em] text-ink-900">
          Lemon Learning
        </span>
        <span className="mt-1.5 whitespace-nowrap text-[0.5rem] font-bold uppercase tracking-[0.24em] text-brand-600">
          School · University · Professional
        </span>
      </span>
    </Link>
  );
}
