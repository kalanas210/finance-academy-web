"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Mail, Menu, Phone, UserRound, X } from "lucide-react";
import { accountNav, nav, site, teachersNav, teachNav } from "@/lib/site";
import { cn } from "@/lib/utils";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { RegionChoices, RegionSwitcher } from "@/components/regions/region-switcher";

/* The areas where the account link is allowed to show an unread dot. This
   list gates nothing else, and it is the only reason /api/chat/unread is ever
   asked for.

   "/admin" was in here until the panel moved under its own root layout, which
   renders its own html and body and no site header - this component cannot
   mount on an admin page any more, so the prefix could never match again. It
   was worse than merely dead while it did match: it put a /api/chat/unread
   request on top of every admin page load, asking the PUBLIC session's
   endpoint for a student's unread count on a screen belonging to an
   administrator. That question has no answer now even in principle, because
   an administrator is not a row in `user` at all - they are a separate table
   behind a second Better Auth instance, and neither endpoint this header
   talks to can see one. Do not add it back.

   "/lessons" went with it, for the duller reason that S12 deleted the Whereby
   lesson room and every route under it. It cost nothing at runtime - no page
   mounts there to match it - but a prefix list is read as a list of places
   that exist, and leaving a deleted one in it is how the next reader spends
   ten minutes looking for a route. Scheduled sessions are shown on /account
   and /teacher, both already here. */
const SIGNED_IN_PREFIXES = ["/account", "/teacher"];

type HeaderAuthState = "loading" | "signed-in" | "signed-out";

/**
 * Resolve auth in the browser so the root layout stays static. Better Auth
 * answers `null` for a signed-out visitor and a session object for a signed-in
 * one. Re-reading after navigation lets a login or logout update this persistent
 * header without a full page refresh.
 */
function useHeaderAuth(pathname: string): HeaderAuthState {
  const [state, setState] = useState<HeaderAuthState>("loading");

  useEffect(() => {
    let cancelled = false;

    const read = async () => {
      try {
        const response = await fetch("/api/auth/get-session", { cache: "no-store" });
        const session = response.ok ? await response.json() : null;
        if (!cancelled) setState(session?.user ? "signed-in" : "signed-out");
      } catch {
        if (!cancelled) setState("signed-out");
      }
    };

    void read();

    return () => {
      cancelled = true;
    };
  }, [pathname]);

  return state;
}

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
function useUnreadDot(pathname: string, signedIn: boolean): boolean {
  const [unread, setUnread] = useState(0);
  const inApp = SIGNED_IN_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  useEffect(() => {
    /* Nothing to ask and nothing to clear: the return value below already
       reads false outside the signed-in areas, so a marketing page never
       renders a dot even if a count is still sitting in state from before. */
    if (!inApp || !signedIn) return;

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
  }, [inApp, pathname, signedIn]);

  return signedIn && inApp && unread > 0;
}

export function SiteHeader() {
  const pathname = usePathname();
  const authState = useHeaderAuth(pathname);
  const hasUnread = useUnreadDot(pathname, authState === "signed-in");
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
          "fixed inset-x-0 top-0 z-50 transition-all duration-300 ease-[cubic-bezier(.16,1,.3,1)]",
          hidden && !open ? "-translate-y-full" : "translate-y-0",
          scrolled 
            ? "bg-white/90 backdrop-blur-md shadow-[var(--shadow-card)] border-b border-transparent" 
            : "bg-transparent lg:bg-white border-b-transparent lg:border-b-line",
        )}
      >
        <div className="container-site flex h-[80px] items-center justify-between gap-4 lg:h-[90px] min-[1200px]:grid min-[1200px]:grid-cols-[1fr_auto_1fr]">
          <div className={cn(
            "flex items-center transition-opacity duration-300",
            !scrolled && "opacity-0 pointer-events-none min-[1200px]:opacity-100 min-[1200px]:pointer-events-auto"
          )}>
            <Brand />
          </div>

          <nav className="hidden items-center justify-center gap-1 min-[1200px]:flex">
            {nav.map((item) => {
              const active =
                item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={cn(
                    "relative rounded-full px-4 py-2 text-[0.95rem] font-medium transition-all duration-200",
                    active ? "bg-ink-900/5 text-pine-800" : "text-ink-500 hover:bg-ink-900/5 hover:text-ink-900",
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>

          <div className="flex items-center justify-end gap-3 min-[1200px]:gap-4">
            <RegionSwitcher className="hidden min-[1200px]:block" />

            <div className="hidden items-center gap-1.5 min-[1200px]:flex">
              {authState === "loading" ? (
                <span
                  aria-hidden
                  className="h-10 w-[132px] animate-pulse rounded-full bg-ink-900/5"
                />
              ) : authState === "signed-in" ? (
                <Link
                  href={accountNav.href}
                  aria-label="Open your profile"
                  title="Your profile"
                  className={cn(
                    "relative grid size-11 place-items-center rounded-full border transition-all duration-200",
                    pathname.startsWith(accountNav.href)
                      ? "border-brand-300 bg-brand-50 text-brand-800"
                      : "border-line-strong bg-white text-ink-700 hover:border-brand-400 hover:bg-brand-50 hover:text-brand-800",
                  )}
                >
                  <UserRound className="size-[1.15rem]" aria-hidden />
                  {hasUnread ? (
                    <>
                      <span
                        aria-hidden
                        className="absolute right-0.5 top-0.5 size-2.5 rounded-full border-2 border-white bg-accent-400"
                      />
                      <span className="sr-only">You have unread messages</span>
                    </>
                  ) : null}
                </Link>
              ) : (
                <>
                  <Link
                    href="/login"
                    className="inline-flex h-11 shrink-0 items-center whitespace-nowrap rounded-full px-3.5 text-[0.82rem] font-semibold text-ink-600 transition-colors hover:bg-ink-900/5 hover:text-pine-800"
                  >
                    Log in
                  </Link>
                  <Link
                    href="/signup"
                    className="inline-flex h-11 shrink-0 items-center whitespace-nowrap rounded-full border border-line-strong bg-white px-4 text-[0.82rem] font-semibold text-pine-900 transition-colors hover:border-brand-400 hover:bg-brand-50"
                  >
                    Register
                  </Link>
                </>
              )}
            </div>

            <ButtonLink href="/teachers" size="sm" className="hidden sm:inline-flex rounded-full px-6">
              Book a Session <Arrow />
            </ButtonLink>

            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label="Open menu"
              className="grid size-11 shrink-0 place-items-center rounded-full border border-line-strong text-ink-800 transition-colors bg-white/90 backdrop-blur-md hover:bg-white min-[1200px]:hidden"
            >
              <Menu className="size-5" />
            </button>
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

                {authState === "signed-in" ? (
                  <Link
                    href={accountNav.href}
                    className={cn(
                      "flex items-center justify-between border-b border-line py-4 text-lg font-semibold transition-colors",
                      pathname.startsWith(accountNav.href)
                        ? "text-pine-700"
                        : "text-ink-800 hover:text-ink-900",
                    )}
                  >
                    Your profile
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
                ) : null}
              </nav>

              <div className="mt-8 flex flex-col gap-3">
                {authState === "signed-out" ? (
                  <div className="grid grid-cols-2 gap-3">
                    <ButtonLink href="/login" variant="outline" size="md" className="px-4">
                      Log in
                    </ButtonLink>
                    <ButtonLink href="/signup" variant="secondary" size="md" className="px-4">
                      Register
                    </ButtonLink>
                  </div>
                ) : null}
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
    <Link href="/" className="flex shrink-0 items-center">
      <Image
        src="/logo.jpeg"
        alt="Lemon Learning"
        width={1254}
        height={1254}
        priority
        className="size-12 shrink-0 rounded-[6px] object-contain lg:size-14"
      />
    </Link>
  );
}
