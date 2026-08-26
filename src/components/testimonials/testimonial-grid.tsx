"use client";

import Image from "next/image";
import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Quote, Star } from "lucide-react";
import { testimonialFilters, testimonials } from "@/lib/content";
import { cn } from "@/lib/utils";

export function TestimonialGrid() {
  const [filter, setFilter] = useState<string>("All");

  const visible = useMemo(
    () => (filter === "All" ? testimonials : testimonials.filter((t) => t.tags.includes(filter))),
    [filter],
  );

  return (
    <div>
      {/* Wrapping rather than scrolling: a hidden-scrollbar strip gives a phone
          no hint that there are more filters off the right edge. */}
      <div className="-mx-1 flex flex-wrap gap-2 px-1 pb-1">
        {testimonialFilters.map((f) => {
          const active = f === filter;
          return (
            <button
              key={f}
              type="button"
              onClick={() => setFilter(f)}
              aria-pressed={active}
              className={cn(
                "relative shrink-0 rounded-[5px] px-5 py-2.5 text-[0.875rem] font-semibold transition-colors duration-200",
                active ? "text-white" : "text-ink-500 hover:text-ink-900",
              )}
            >
              {active ? (
                <motion.span
                  layoutId="testimonial-filter"
                  className="absolute inset-0 rounded-full bg-pine-800"
                  transition={{ type: "spring", stiffness: 380, damping: 34 }}
                />
              ) : (
                <span className="absolute inset-0 rounded-full border border-line" />
              )}
              <span className="relative">{f}</span>
            </button>
          );
        })}
      </div>

      <motion.div layout className="mt-8 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
        <AnimatePresence mode="popLayout">
          {visible.map((t) => (
            <motion.article
              key={t.id}
              layout
              initial={{ opacity: 0, scale: 0.96 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.96 }}
              transition={{ duration: 0.32, ease: [0.16, 1, 0.3, 1] }}
              /* min-w-0: the truncated student name is white-space: nowrap, so
                 without this the card's intrinsic width stretches its own grid
                 track and the card hangs off a 320px screen. */
              className="group flex h-full min-w-0 flex-col rounded-2xl border border-line bg-white p-6 transition-shadow duration-500 hover:shadow-[var(--shadow-lift)] sm:p-7"
            >
              <div className="flex items-start justify-between">
                <Quote className="size-8 text-brand-100 transition-colors duration-500 group-hover:text-brand-200" />
                <div className="flex gap-0.5">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <Star key={i} className="size-3.5 fill-accent-400 text-accent-400" />
                  ))}
                </div>
              </div>

              <h3 className="mt-5 text-[1.1rem] leading-snug">{t.quote}</h3>
              <p className="mt-4 flex-1 text-[0.9375rem] leading-relaxed text-ink-500">{t.body}</p>

              <div className="mt-6 flex flex-wrap gap-1.5">
                {t.tags.map((tag) => (
                  <span
                    key={tag}
                    className="rounded-[5px] bg-canvas-2 px-2.5 py-1 text-[0.7rem] font-semibold text-ink-500"
                  >
                    {tag}
                  </span>
                ))}
              </div>

              <div className="mt-6 flex items-center gap-3.5 border-t border-line pt-5">
                <span className="grid size-11 shrink-0 place-items-center rounded-full bg-pine-800 font-sans text-[0.75rem] font-bold text-accent-300">
                  {t.initials}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-[0.9rem] font-semibold text-ink-900">{t.name}</p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-[0.78rem] text-ink-400">
                    <Image
                      src={t.flag}
                      alt=""
                      width={18}
                      height={13}
                      className="h-3 w-[18px] rounded-[2px] object-cover"
                    />
                    {t.role} · {t.country}
                  </p>
                </div>
              </div>
            </motion.article>
          ))}
        </AnimatePresence>
      </motion.div>

      {visible.length === 0 ? (
        <p className="mt-10 rounded-2xl border border-dashed border-line py-14 text-center text-ink-400">
          No testimonials in this category yet.
        </p>
      ) : null}
    </div>
  );
}
