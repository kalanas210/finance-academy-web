"use client";

import { motion } from "motion/react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

export const STEPS = ["Package", "Date", "Time", "Your details", "Payment", "Confirmed"] as const;

export function Stepper({ current }: { current: number }) {
  const pct = (current / (STEPS.length - 1)) * 100;

  return (
    <div>
      {/* Mobile: progress bar + label */}
      <div className="lg:hidden">
        <div className="flex items-baseline justify-between">
          <p className="text-lg text-ink-900">{STEPS[current]}</p>
          <p className="text-[0.75rem] font-semibold uppercase tracking-[0.14em] text-ink-400">
            Step {current + 1} of {STEPS.length}
          </p>
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-line">
          <motion.div
            className="h-full rounded-full bg-[linear-gradient(90deg,var(--color-brand-600),var(--color-accent-400))]"
            animate={{ width: `${Math.max(pct, 6)}%` }}
            transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
          />
        </div>
      </div>

      {/* Desktop: full rail */}
      <ol className="relative hidden items-center justify-between lg:flex">
        <span className="absolute inset-x-0 top-[18px] h-px bg-line" />
        <motion.span
          className="absolute left-0 top-[18px] h-px bg-brand-500"
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
        />
        {STEPS.map((label, i) => {
          const done = i < current;
          const active = i === current;
          return (
            <li key={label} className="relative flex flex-col items-center gap-2.5">
              <span
                className={cn(
                  "grid size-9 place-items-center rounded-full border-2 bg-white text-[0.8rem] font-bold transition-all duration-400",
                  done && "border-brand-500 bg-brand-500 text-white",
                  active && "border-navy-800 bg-navy-800 text-white",
                  !done && !active && "border-line text-ink-300",
                )}
              >
                {done ? <Check className="size-4" strokeWidth={3} /> : i + 1}
              </span>
              <span
                className={cn(
                  "whitespace-nowrap text-[0.78rem] font-medium transition-colors",
                  active ? "text-ink-900" : done ? "text-brand-600" : "text-ink-300",
                )}
              >
                {label}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
