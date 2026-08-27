"use client";

import { motion } from "motion/react";
import { Check } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * The step rail above a multi-step flow.
 *
 * The labels used to be baked into this file, which was fine while there was
 * exactly one wizard on the site. The marketplace checkout has a different
 * shape, so the labels became a prop.
 *
 * `steps` is required rather than defaulted. It was briefly defaulted to the
 * retired single-tutor wizard's six labels so that wizard kept compiling while
 * both changes were in flight, but the wizard is gone and a default nobody
 * passes is just a way to render "Package, Date, Time..." above a flow that has
 * none of those steps, with nothing failing to say so.
 */

/** The marketplace checkout's labels. */
export const CHECKOUT_STEPS = ["Time", "Your details", "Payment", "Confirmed"] as const;

export function Stepper({
  current,
  steps,
}: {
  /** 0-based index. */
  current: number;
  /** "Step N of M" reads its length. */
  steps: readonly string[];
}) {
  /* A one-step rail has no distance to fill, and dividing by zero here would
     paint the bar as NaN% and silently drop it. */
  const pct = steps.length > 1 ? (current / (steps.length - 1)) * 100 : 100;

  return (
    <div>
      {/* Mobile: progress bar + label */}
      <div className="lg:hidden">
        <div className="flex items-baseline justify-between">
          <p className="text-lg text-ink-900">{steps[current]}</p>
          <p className="text-[0.85rem] font-semibold text-ink-400">
            Step {current + 1} of {steps.length}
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
        {steps.map((label, i) => {
          const done = i < current;
          const active = i === current;
          return (
            <li key={label} className="relative flex flex-col items-center gap-2.5">
              <span
                className={cn(
                  "grid size-9 place-items-center rounded-full border-2 bg-white text-[0.8rem] font-bold transition-all duration-400",
                  done && "border-brand-500 bg-brand-500 text-white",
                  active && "border-pine-800 bg-pine-800 text-white",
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
