"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Mail, Menu, Phone, X } from "lucide-react";
import { nav, regions, site } from "@/lib/site";
import { cn } from "@/lib/utils";
import { Arrow, ButtonLink } from "@/components/ui/button";

export function SiteHeader() {
  const pathname = usePathname();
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

  /* Past 960px the drawer is display:none, which on its own would strand the
     body scroll lock and leave the page frozen after a rotation. Closing it
     explicitly keeps the two in step. */
  useEffect(() => {
    if (!open) return;
    const mq = window.matchMedia("(min-width: 960px)");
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
          "fixed inset-x-0 top-0 z-50 border-t-[3px] border-t-[#cfe2f2] bg-shell transition-transform duration-300 ease-[cubic-bezier(.16,1,.3,1)]",
          hidden && !open ? "-translate-y-full" : "translate-y-0",
        )}
      >
        {/* Utility bar */}
        <div
          className={cn(
            "hidden overflow-hidden border-b border-white/8 transition-all duration-300 lg:block",
            scrolled ? "h-0 border-b-0 opacity-0" : "h-10 opacity-100",
          )}
        >
          <div className="container-site flex h-10 items-center justify-between text-[0.75rem]">
            <div className="flex items-center gap-3 text-white/50">
              <span className="font-medium">Online coaching across</span>
              {regions.map((r) => (
                <span key={r.name} className="flex items-center gap-1.5 text-white/75">
                  <Image
                    src={r.flag}
                    alt=""
                    width={20}
                    height={14}
                    className="h-3.5 w-5 object-cover ring-1 ring-white/15"
                  />
                  {r.name}
                </span>
              ))}
            </div>
            <div className="flex items-center gap-7 text-white/60">
              <a
                href={`mailto:${site.email}`}
                className="flex items-center gap-2 transition-colors hover:text-accent-300"
              >
                <Mail className="size-3.5" /> {site.email}
              </a>
              <a
                href={`tel:${site.phone.replace(/\s/g, "")}`}
                className="flex items-center gap-2 transition-colors hover:text-accent-300"
              >
                <Phone className="size-3.5" /> {site.phone}
              </a>
            </div>
          </div>
        </div>

        {/* Main bar */}
        <div className="border-b border-white/10">
          <div className="container-site flex h-[68px] items-center justify-between gap-4 lg:h-[76px] min-[960px]:gap-6 xl:gap-8">
            <Brand />

            <nav className="hidden items-center gap-6 min-[960px]:flex xl:gap-8">
              {nav.map((item) => {
                const active =
                  item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={cn(
                      "relative py-2 text-[0.9rem] font-semibold transition-colors duration-200",
                      active ? "text-accent-300" : "text-white/80 hover:text-white",
                    )}
                  >
                    {item.label}
                    {active ? (
                      <motion.span
                        layoutId="nav-active"
                        className="absolute inset-x-0 -bottom-[3px] h-[3px] bg-accent-500"
                        transition={{ type: "spring", stiffness: 380, damping: 32 }}
                      />
                    ) : null}
                  </Link>
                );
              })}
            </nav>

            <div className="flex items-center gap-3">
              <ButtonLink href="/book" size="sm" className="hidden sm:inline-flex">
                Book a Session <Arrow />
              </ButtonLink>

              <button
                type="button"
                onClick={() => setOpen(true)}
                aria-label="Open menu"
                className="grid size-11 shrink-0 place-items-center border border-white/25 text-white transition-colors hover:bg-white/10 min-[960px]:hidden"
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
              className="fixed inset-0 z-[60] bg-navy-950/70 min-[960px]:hidden"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setOpen(false)}
            />
            <motion.aside
              className="fixed right-0 top-0 z-[61] flex h-dvh w-[min(400px,88vw)] flex-col overflow-y-auto overscroll-contain drawer-tight bg-navy-900 pb-8 pl-6 pr-[max(1.5rem,env(safe-area-inset-right))] pt-6 text-white sm:pl-7 min-[960px]:hidden"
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
                  className="grid size-11 place-items-center border border-white/20 transition-colors hover:bg-white/10"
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
                        "flex items-center justify-between border-b border-white/10 py-4 text-lg font-semibold transition-colors",
                        active ? "text-accent-300" : "text-white/85 hover:text-white",
                      )}
                    >
                      {item.label}
                      <span className="text-[0.65rem] font-bold tracking-[0.2em] text-white/25">
                        {String(i + 1).padStart(2, "0")}
                      </span>
                    </Link>
                  );
                })}
              </nav>

              <div className="mt-8 flex flex-col gap-3">
                <ButtonLink href="/book" size="lg" className="w-full justify-between">
                  Book a Session <Arrow />
                </ButtonLink>
                <ButtonLink
                  href="/contact"
                  variant="light"
                  size="lg"
                  className="w-full justify-between"
                >
                  Contact Jayanath <Arrow />
                </ButtonLink>
              </div>

              <div className="drawer-foot mt-auto space-y-3 pt-10 text-sm text-white/55">
                <a href={`mailto:${site.email}`} className="flex items-center gap-3 hover:text-white">
                  <Mail className="size-4 text-accent-400" /> {site.email}
                </a>
                <a
                  href={`tel:${site.phone.replace(/\s/g, "")}`}
                  className="flex items-center gap-3 hover:text-white"
                >
                  <Phone className="size-4 text-accent-400" /> {site.phone}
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
    <Link href="/" className="flex flex-col leading-none">
      <span className="text-[1.3rem] font-semibold tracking-[-0.03em] text-white">
        Finance Academy
      </span>
      <span className="mt-2 text-[0.5625rem] font-bold uppercase tracking-[0.24em] text-accent-300/80">
        by Jayanath Perera
      </span>
    </Link>
  );
}
