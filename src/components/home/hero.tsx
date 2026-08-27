"use client";

/**
 * NOT CURRENTLY MOUNTED. Kept deliberately, pending a client decision.
 *
 * This is the four-stage slideshow hero (School, University, Professional,
 * Career) the client reviewed and signed off in August 2026. S2 replaced the
 * home page with the regional landing, whose hero names the visitor's own
 * qualifications instead, so nothing renders this today.
 *
 * It has not been deleted because retiring an approved piece of design is the
 * client's call, not a side effect of the region work. If they want the
 * slideshow back on `/`, it goes in `RegionLanding` in place of `RegionHero`,
 * and the region then has to reach it as a prop.
 */

import Image from "next/image";
import { Fragment, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { heroSlides } from "@/lib/content";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const AUTOPLAY_MS = 7000;

export function Hero() {
  const [index, setIndex] = useState(0);
  /* Choosing a stage by hand is a statement of intent, so autoplay stops for
     good instead of yanking the slide away five seconds later. */
  const [manual, setManual] = useState(false);
  const reduce = useReducedMotion();

  /* A reader who has asked for reduced motion keeps the first slide, rather
     than a full-bleed photograph that changes under them every seven seconds. */
  useEffect(() => {
    if (reduce || manual) return;
    const t = window.setInterval(() => setIndex((i) => (i + 1) % heroSlides.length), AUTOPLAY_MS);
    return () => window.clearInterval(t);
  }, [reduce, manual]);

  const slide = heroSlides[index];

  return (
    <section className="hero-min relative isolate flex flex-col overflow-hidden bg-canvas pt-[72px] lg:pt-[80px]">
      <div className="absolute inset-x-0 bottom-0 top-[72px] -z-10 lg:top-[80px]">
        <AnimatePresence initial={false}>
          <motion.div
            key={slide.image}
            className="absolute inset-0"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 1, ease: "easeInOut" }}
          >
            {/* The photographs keep their subjects right of centre, so the
                portrait crop on a phone anchors right too. */}
            <Image
              src={slide.image}
              alt=""
              fill
              priority
              sizes="100vw"
              className="object-cover object-[68%_top] lg:object-[center_top]"
            />
          </motion.div>
        </AnimatePresence>

        {/* Paper wash: just enough seat for the copy, gone well before the
            people. The photographs already carry soft defocused foliage on
            their left, so the room is meant to show through here. */}
        <div className="absolute inset-0 hidden bg-[linear-gradient(90deg,rgba(251,250,242,.93)_0%,rgba(251,250,242,.78)_32%,rgba(251,250,242,.3)_56%,rgba(251,250,242,0)_76%)] lg:block" />
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(251,250,242,.92)_0%,rgba(251,250,242,.76)_48%,rgba(251,250,242,.38)_100%)] lg:hidden" />
        {/* Seats the journey line and the section seam on paper. */}
        <div className="absolute inset-x-0 bottom-0 h-40 bg-[linear-gradient(0deg,rgba(251,250,242,.88),rgba(251,250,242,.4)_55%,transparent)]" />
      </div>

      <div className="container-site flex flex-1 flex-col justify-center py-14 lg:py-16">
        <div className="max-w-[46rem]">
          <div className="grid">
            <AnimatePresence initial={false}>
              <motion.div
                key={index}
                className="[grid-area:1/1]"
                initial={{ opacity: 0, y: reduce ? 0 : 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: reduce ? 0 : -12 }}
                transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
              >
                {/* One quiet chip instead of a tracked-caps eyebrow. */}
                <p className="inline-flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-[6px] border border-ink-900/10 bg-white/75 py-2 pl-3.5 pr-4 shadow-[var(--shadow-card)] backdrop-blur-sm">
                  <span aria-hidden className="size-2 shrink-0 rotate-45 bg-accent-400" />
                  <span className="text-[0.85rem] font-semibold text-pine-800">{slide.tag}</span>
                  <span aria-hidden className="hidden h-3.5 w-px bg-ink-900/15 sm:block" />
                  <span className="text-[0.85rem] font-medium text-ink-500">{slide.scope}</span>
                </p>

                <h1 className="mt-6 text-[clamp(1.9rem,7.5vw,2.2rem)] sm:text-[clamp(2.2rem,4.6vw,3.75rem)]">
                  {slide.title} <span className="mark-lemon">{slide.accent}</span>
                </h1>

                <p className="mt-6 max-w-[35rem] text-[1.0625rem] leading-relaxed text-ink-700 sm:text-[1.15rem]">
                  {slide.copy}
                </p>
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
            <ButtonLink href="/teachers" size="lg" className="sm:min-w-[248px] sm:justify-between">
              Book Your First Session <Arrow />
            </ButtonLink>
            <ButtonLink
              href="/courses"
              variant="outline"
              size="lg"
              className="sm:min-w-[208px] sm:justify-between"
            >
              Explore Courses <Arrow />
            </ButtonLink>
          </div>

          {/* The slideshow drawn as the journey itself: four stops on one
              line, the lemon stop marking where the story is right now. */}
          <div className="mt-12">
            <p className="text-[0.9rem] font-medium text-ink-500">
              One tutor for the whole journey
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-0 sm:flex-nowrap sm:gap-0">
              {heroSlides.map((s, i) => {
                const active = i === index;
                const passed = i < index;
                return (
                  <Fragment key={s.stage}>
                    {i > 0 ? (
                      <span
                        aria-hidden
                        className={cn(
                          "mx-3 hidden h-px w-8 shrink-0 transition-colors duration-500 sm:block sm:w-10",
                          i <= index ? "bg-pine-700/70" : "bg-ink-900/20",
                        )}
                      />
                    ) : null}
                    <button
                      type="button"
                      onClick={() => {
                        setIndex(i);
                        setManual(true);
                      }}
                      aria-current={active}
                      aria-label={`Show the ${s.stage} stage`}
                      className="group flex shrink-0 items-center gap-2.5 py-2"
                    >
                      <span
                        className={cn(
                          "grid size-[18px] place-items-center rounded-full border-2 transition-all duration-300",
                          active && "border-pine-800 bg-accent-400 shadow-[0_0_0_4px_rgba(240,211,33,.3)]",
                          passed && "border-pine-700 bg-pine-700",
                          !active && !passed && "border-ink-900/30 bg-white group-hover:border-pine-600",
                        )}
                      >
                        {passed ? (
                          <svg
                            viewBox="0 0 10 10"
                            aria-hidden
                            className="size-2 text-white"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          >
                            <path d="m1.5 5.2 2.3 2.3 4.7-5" />
                          </svg>
                        ) : null}
                      </span>
                      <span
                        className={cn(
                          "whitespace-nowrap text-[0.9rem] transition-colors duration-300",
                          active
                            ? "font-semibold text-ink-900"
                            : passed
                              ? "font-medium text-pine-700"
                              : "font-medium text-ink-500 group-hover:text-ink-800",
                        )}
                      >
                        {s.stage}
                      </span>
                    </button>
                  </Fragment>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
