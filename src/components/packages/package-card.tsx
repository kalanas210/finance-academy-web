"use client";

import { Check, Clock3 } from "lucide-react";
import type { CoachingPackage } from "@/lib/packages";
import { useRegion } from "@/components/regions/region-provider";
import { currencyFor, formatCurrency, formatMoney, priceFor } from "@/lib/money";
import type { RegionId } from "@/lib/regions";
import { cn } from "@/lib/utils";

type Props = {
  pkg: CoachingPackage;
  selected?: boolean;
  onSelect?: (id: string) => void;
  /** Compact cards hide the includes list, used on the home page strip. */
  compact?: boolean;
  /**
   * Pins the price to one region instead of following the reader's.
   *
   * Worth doing wherever the server already knows the answer. On /nz the URL
   * settles it at build time, so passing it here means the prerendered HTML
   * carries New Zealand dollars rather than showing US dollars until
   * hydration corrects them. That matters on exactly the pages built to be
   * found by a search engine, which reads the HTML and not the correction.
   */
  region?: RegionId;
};

export function PackageCard({ pkg, selected, onSelect, compact, region: pinned }: Props) {
  const interactive = Boolean(onSelect);
  const Wrapper = interactive ? "button" : "div";

  /* Prices follow the reader's region. On a prerendered page the server
     renders the global figure and the provider corrects it after mount,
     which is the trade that keeps these pages static. */
  const { region: reader } = useRegion();
  const region = pinned ?? reader;
  const price = priceFor(region, pkg.prices);

  return (
    <Wrapper
      {...(interactive
        ? {
            type: "button" as const,
            onClick: () => onSelect?.(pkg.id),
            "aria-pressed": selected,
          }
        : {})}
      className={cn(
        "group relative flex h-full w-full flex-col rounded-2xl border bg-white p-6 text-left transition-all duration-400 ease-[cubic-bezier(.16,1,.3,1)] sm:p-7",
        selected
          ? "border-brand-500 shadow-[0_0_0_3px_var(--color-brand-100),var(--shadow-lift)]"
          : "border-line-strong shadow-[var(--shadow-card)] hover:-translate-y-1 hover:border-brand-400 hover:shadow-[var(--shadow-lift)]",
      )}
    >
      {pkg.badge ? (
        <span
          className={cn(
            "absolute -top-3 left-6 rounded-[5px] px-3 py-1 text-[0.72rem] font-bold",
            pkg.popular ? "bg-accent-500 text-pine-950" : "bg-pine-800 text-white",
          )}
        >
          {pkg.badge}
        </span>
      ) : null}

      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-[1.15rem] leading-snug">{pkg.name}</h3>
          {pkg.hours ? (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-[5px] bg-canvas-2 px-2.5 py-1 text-[0.7rem] font-semibold text-ink-500">
              <Clock3 className="size-3" />
              {pkg.hours} hrs · {pkg.sessionMinutes} min sessions
            </p>
          ) : null}
        </div>

        {interactive ? (
          <span
            className={cn(
              "mt-1 grid size-6 shrink-0 place-items-center rounded-full border-2 transition-all duration-300",
              selected
                ? "border-brand-500 bg-brand-500 text-white"
                : "border-line-strong text-transparent group-hover:border-brand-300",
            )}
          >
            <Check className="size-3.5" strokeWidth={3.5} />
          </span>
        ) : null}
      </div>

      <p className="mt-4 text-[0.9rem] leading-relaxed text-ink-500">{pkg.summary}</p>

      {!compact ? (
        <ul className="mt-5 space-y-2.5 border-t border-line pt-5">
          {pkg.includes.map((inc) => (
            <li key={inc} className="flex items-start gap-2.5 text-[0.875rem] text-ink-700">
              <span className="mt-[3px] grid size-4 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-700">
                <Check className="size-2.5" strokeWidth={3.5} />
              </span>
              {inc}
            </li>
          ))}
        </ul>
      ) : null}

      <div className="mt-auto flex flex-wrap items-end justify-between gap-x-3 gap-y-1 pt-6">
        <div>
          {pkg.compareAtPrices ? (
            <p className="text-[0.8rem] text-ink-500 line-through">
              {formatMoney(region, pkg.compareAtPrices)}
            </p>
          ) : null}
          <p className="whitespace-nowrap text-[clamp(1.35rem,1.4vw,1.65rem)] leading-none text-ink-900">
            {price === 0 ? "Free" : formatMoney(region, pkg.prices)}
          </p>
        </div>
        {pkg.hours && price > 0 ? (
          <p className="whitespace-nowrap pb-1 text-[0.72rem] text-ink-400">
            {formatCurrency(Math.round(price / pkg.hours), currencyFor(region))}/hr
          </p>
        ) : null}
      </div>
    </Wrapper>
  );
}
