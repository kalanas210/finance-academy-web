"use client";

import { useEffect, useId, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown } from "lucide-react";
import { useRegion } from "@/components/regions/region-provider";
import { RegionFlag } from "@/components/regions/region-flag";
import { REGIONS, REGION_LIST, toRegion, type RegionId } from "@/lib/regions";
import { cn } from "@/lib/utils";

/**
 * Picking a region.
 *
 * Two layouts, one behaviour. The header wants a compact button that opens a
 * menu; the mobile drawer has room to lay the four out as a list, and a
 * dropdown inside a slide-over is fiddly on a phone.
 *
 * Until the provider has read the cookie the label reads "Global", because
 * that is what the prerendered HTML says. Correcting it before that point
 * would be a hydration mismatch.
 */

/**
 * Which region the control should show, and what picking one should do.
 *
 * On a regional landing page the URL is the stronger statement: /lk is a page
 * about Sri Lanka whoever is reading it, so the control reads "LK" there even
 * if the visitor's saved region is New Zealand, and picking a different one
 * moves them to the equivalent page rather than leaving the header disagreeing
 * with the page under it. Everywhere else the saved preference is all there
 * is, and picking one just updates it in place.
 */
function useRegionControl() {
  const { region, setRegion } = useRegion();
  const router = useRouter();
  const pathname = usePathname();

  const pageRegion = toRegion(pathname.slice(1));
  const active = pageRegion ?? region;

  const pick = (next: RegionId) => {
    setRegion(next);
    if (pageRegion && next !== pageRegion) router.push(`/${next}`);
  };

  return { active, pick };
}

export function RegionSwitcher({ className }: { className?: string }) {
  const { active: region, pick } = useRegionControl();
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const items = useRef<(HTMLButtonElement | null)[]>([]);
  const menuId = useId();
  const hintId = useId();

  const close = (returnFocus: boolean) => {
    setOpen(false);
    /* Focus goes back where it came from on Escape or a choice, but not on an
       outside click, where the reader has already decided where to go. */
    if (returnFocus) trigger.current?.focus();
  };

  useEffect(() => {
    if (!open) return;

    /* Opening lands focus on the current choice, which is what a menu is
       expected to do and what makes the arrow keys useful. */
    const current = REGION_LIST.findIndex((r) => r.id === region);
    items.current[current === -1 ? 0 : current]?.focus();

    const onClick = (e: MouseEvent) => {
      if (!wrap.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onClick);
    return () => document.removeEventListener("mousedown", onClick);
  }, [open, region]);

  /** The keyboard contract role="menu" promises: arrows, Home, End, Escape. */
  const onMenuKeyDown = (e: React.KeyboardEvent) => {
    const last = REGION_LIST.length - 1;
    const at = items.current.findIndex((el) => el === document.activeElement);

    switch (e.key) {
      case "ArrowDown":
        e.preventDefault();
        items.current[at >= last ? 0 : at + 1]?.focus();
        break;
      case "ArrowUp":
        e.preventDefault();
        items.current[at <= 0 ? last : at - 1]?.focus();
        break;
      case "Home":
        e.preventDefault();
        items.current[0]?.focus();
        break;
      case "End":
        e.preventDefault();
        items.current[last]?.focus();
        break;
      case "Escape":
        e.preventDefault();
        close(true);
        break;
      case "Tab":
        close(false);
        break;
    }
  };

  const active = REGIONS[region];

  return (
    <div ref={wrap} className={cn("relative", className)}>
      <button
        ref={trigger}
        type="button"
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label={`Region: ${active.label}. Change region`}
        className="flex items-center gap-2 rounded-[6px] border border-line-strong bg-white px-2.5 py-[7px] text-[0.85rem] font-semibold text-ink-800 transition-colors hover:border-brand-400 hover:text-brand-700"
      >
        <RegionFlag id={region} />
        <span>{active.short}</span>
        <ChevronDown
          className={cn("size-3.5 text-ink-400 transition-transform", open && "rotate-180")}
        />
      </button>

      <AnimatePresence>
        {open ? (
          <motion.div
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            className="absolute right-0 top-[calc(100%+8px)] z-[70] w-[240px] overflow-hidden rounded-xl border border-line-strong bg-white p-1.5 shadow-[var(--shadow-pop)]"
          >
            {/* Outside the menu element: role="menu" may only own menu items,
                so a stray paragraph inside it is both invalid and unread. */}
            <p id={hintId} className="px-2.5 pb-1.5 pt-1 text-[0.75rem] text-ink-500">
              Prices and courses follow your region.
            </p>

            <div id={menuId} role="menu" aria-labelledby={hintId} onKeyDown={onMenuKeyDown}>
              {REGION_LIST.map((r, i) => (
                <button
                  key={r.id}
                  ref={(el) => {
                    items.current[i] = el;
                  }}
                  type="button"
                  role="menuitemradio"
                  aria-checked={r.id === region}
                  tabIndex={r.id === region ? 0 : -1}
                  onClick={() => {
                    pick(r.id);
                    close(true);
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-[6px] px-2.5 py-2 text-left text-[0.875rem] transition-colors",
                    r.id === region
                      ? "bg-canvas-2 font-semibold text-pine-800"
                      : "text-ink-700 hover:bg-canvas-2",
                  )}
                >
                  <RegionFlag id={r.id} />
                  <span className="flex-1">{r.label}</span>
                  <span className="text-[0.75rem] text-ink-500">{r.currency}</span>
                  <Check
                    className={cn(
                      "size-3.5 shrink-0",
                      r.id === region ? "text-brand-600" : "text-transparent",
                    )}
                  />
                </button>
              ))}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

/** The drawer variant: no dropdown, just the four laid out. */
export function RegionChoices({ onPick }: { onPick?: () => void }) {
  const { active: region, pick } = useRegionControl();
  const labelId = useId();

  return (
    <div>
      <p id={labelId} className="text-[0.8rem] font-semibold text-ink-700">
        Your region
      </p>
      <p className="mt-1 text-[0.8rem] leading-relaxed text-ink-500">
        Prices and courses follow your region.
      </p>

      {/* Four mutually exclusive choices, which is a radio group rather than
          four independent toggles. */}
      <div role="radiogroup" aria-labelledby={labelId} className="mt-3 grid grid-cols-2 gap-2">
        {REGION_LIST.map((r) => (
          <button
            key={r.id}
            type="button"
            role="radio"
            aria-checked={r.id === region}
            onClick={() => {
              pick(r.id);
              onPick?.();
            }}
            className={cn(
              "flex items-center gap-2 rounded-[6px] border px-3 py-2.5 text-left text-[0.85rem] font-semibold transition-colors",
              r.id === region
                ? "border-brand-500 bg-brand-50 text-pine-800"
                : "border-line-strong text-ink-700 hover:border-brand-400",
            )}
          >
            <RegionFlag id={r.id} />
            <span className="flex-1 truncate">{r.short}</span>
            <span className="text-[0.72rem] font-medium text-ink-500">{r.currency}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

