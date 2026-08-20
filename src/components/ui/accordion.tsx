"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";

export type AccordionItem = { q: string; a: string };

export function Accordion({
  items,
  defaultOpen = 0,
  tone = "light",
}: {
  items: readonly AccordionItem[];
  defaultOpen?: number | null;
  tone?: "light" | "dark";
}) {
  const [open, setOpen] = useState<number | null>(defaultOpen);
  const dark = tone === "dark";

  return (
    <div className={cn("divide-y", dark ? "divide-white/10" : "divide-line")}>
      {items.map((item, i) => {
        const isOpen = open === i;
        return (
          <div key={item.q}>
            <button
              type="button"
              onClick={() => setOpen(isOpen ? null : i)}
              aria-expanded={isOpen}
              className="flex w-full items-center justify-between gap-6 py-5 text-left"
            >
              <span
                className={cn(
                  "text-[1.075rem] leading-snug transition-colors sm:text-[1.15rem]",
                  dark
                    ? isOpen
                      ? "text-accent-300"
                      : "text-white/85"
                    : isOpen
                      ? "text-brand-700"
                      : "text-ink-900",
                )}
              >
                {item.q}
              </span>
              <span
                className={cn(
                  "grid size-9 shrink-0 place-items-center rounded-full border transition-all duration-400",
                  dark
                    ? isOpen
                      ? "rotate-45 border-accent-400 bg-accent-500 text-navy-950"
                      : "border-white/20 text-white/60"
                    : isOpen
                      ? "rotate-45 border-brand-600 bg-brand-600 text-white"
                      : "border-line-strong text-ink-400",
                )}
              >
                <Plus className="size-4" />
              </span>
            </button>

            <AnimatePresence initial={false}>
              {isOpen ? (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: "auto", opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.38, ease: [0.16, 1, 0.3, 1] }}
                  className="overflow-hidden"
                >
                  <p
                    className={cn(
                      "max-w-2xl pb-6 pr-0 text-[0.9375rem] leading-relaxed sm:pr-12",
                      dark ? "text-white/60" : "text-ink-500",
                    )}
                  >
                    {item.a}
                  </p>
                </motion.div>
              ) : null}
            </AnimatePresence>
          </div>
        );
      })}
    </div>
  );
}
