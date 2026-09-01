"use client";

import Image from "next/image";
import { Fragment, useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { heroSlides } from "@/lib/content";
import { RegionFlag } from "@/components/regions/region-flag";
import { REGIONS, type RegionId } from "@/lib/regions";
import { regionContent } from "@/lib/region-content";
import { cn } from "@/lib/utils";

const AUTOPLAY_MS = 7000;

export function RegionHero({ region }: { region: RegionId }) {
  const content = regionContent(region);
  const meta = REGIONS[region];
  const [index, setIndex] = useState(0);
  const [manual, setManual] = useState(false);
  const reduce = useReducedMotion();

  // The first slide is specific to the region (so the visitor sees their own qualifications).
  // The rest of the slides follow the standard journey from the original home page hero.
  const slides = [
    {
      stage: "School",
      image: "/images/hero-new.jpg",
      tag: content.eyebrow,
      scope: `Prices in ${meta.currency}`,
      title: content.title,
      accent: content.accent,
      copy: content.copy,
      isRegion: true,
    },
    ...heroSlides.slice(1).map((s) => ({ ...s, isRegion: false })),
  ];

  useEffect(() => {
    if (reduce || manual) return;
    const t = window.setInterval(() => setIndex((i) => (i + 1) % slides.length), AUTOPLAY_MS);
    return () => window.clearInterval(t);
  }, [reduce, manual, slides.length]);

  const slide = slides[index];

  return (
    <section className="page-hero bg-canvas pt-0 lg:pt-[80px]">
      <div className="container-site flex flex-col-reverse lg:grid lg:grid-cols-2 gap-0 lg:gap-8 items-center lg:min-h-[min(600px,85svh)] pb-8 pt-0 lg:py-16">
        
        {/* Left Side: Content */}
        <div className="relative z-10 flex flex-col justify-center items-center lg:items-start text-center lg:text-left w-[94%] sm:w-[94%] mx-auto lg:mx-0 lg:w-full max-w-[40rem] lg:max-w-none lg:pr-8 -mt-16 sm:-mt-20 lg:mt-0 bg-white/95 backdrop-blur-md lg:bg-transparent p-6 sm:p-8 lg:p-0 rounded-[2rem] lg:rounded-none shadow-[0_20px_40px_rgba(0,0,0,0.12)] lg:shadow-none border border-white/60 lg:border-transparent ring-1 ring-ink-900/5 lg:ring-0">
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
                <p className="inline-flex mx-auto lg:mx-0 max-w-max flex-wrap items-center justify-center gap-x-3 gap-y-1 rounded-full border border-ink-900/10 bg-white py-1.5 lg:py-2 px-4 lg:pl-3 lg:pr-4 shadow-[var(--shadow-card)]">
                  {slide.isRegion ? (
                    <RegionFlag id={region} className="h-4 w-6 shrink-0" />
                  ) : (
                    <span aria-hidden className="size-2 shrink-0 rotate-45 bg-accent-400" />
                  )}
                  <span className="text-[0.85rem] font-semibold text-pine-800">{slide.tag}</span>
                  <span aria-hidden className="hidden h-3.5 w-px bg-ink-900/15 sm:block" />
                  <span className="text-[0.85rem] font-medium text-ink-500">{slide.scope}</span>
                </p>

                <h1 className="mt-5 lg:mt-8 text-[clamp(1.9rem,7.5vw,2.8rem)] sm:text-[clamp(2.5rem,4.6vw,3.8rem)] leading-[1.05] tracking-tight">
                  {slide.title} <span className="mark-lemon">{slide.accent}</span>
                </h1>

                <p className="mt-4 lg:mt-6 max-w-[35rem] text-[1rem] leading-relaxed text-ink-700 sm:text-[1.15rem]">
                  {slide.copy}
                </p>
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="mt-7 lg:mt-10 flex flex-col sm:flex-row flex-wrap justify-center lg:justify-start gap-3 sm:gap-4 relative z-10 w-full lg:w-auto">
            <ButtonLink href="/teachers" size="lg" className="w-full sm:w-auto sm:min-w-[240px] justify-center">
              Book Your First Session <Arrow />
            </ButtonLink>
            <ButtonLink href="/courses" variant="outline" size="lg" className="hidden lg:inline-flex w-full sm:w-auto bg-white hover:bg-canvas sm:min-w-[200px] justify-center">
              Explore Courses <Arrow />
            </ButtonLink>
          </div>
          
          {/* Framer-style Segmented Control Slideshow Navigator */}
          <div className="mt-10 lg:mt-12 hidden lg:block relative z-10">
            <p className="text-[0.85rem] font-medium text-ink-400 mb-4 ml-2">
              One tutor for the whole journey
            </p>
            <div className="inline-flex items-center p-1.5 bg-ink-900/5 rounded-full border border-ink-900/5 shadow-inner">
              {slides.map((s, i) => {
                const active = i === index;
                return (
                  <button
                    key={s.stage}
                    type="button"
                    onClick={() => {
                      setIndex(i);
                      setManual(true);
                    }}
                    aria-current={active}
                    className={cn(
                      "relative px-6 py-2.5 rounded-full text-[0.9rem] font-medium transition-colors duration-300",
                      active ? "text-ink-900" : "text-ink-500 hover:text-ink-700"
                    )}
                  >
                    {active && (
                      <motion.div
                        layoutId="active-slide-pill"
                        className="absolute inset-0 bg-white rounded-full shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                        transition={{ type: "spring", stiffness: 400, damping: 30 }}
                      />
                    )}
                    <span className="relative z-10">{s.stage}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Side: Image */}
        <div className="relative w-[calc(100%+2rem)] -mx-4 sm:w-[calc(100%+4rem)] sm:-mx-8 lg:w-full lg:mx-0 aspect-[4/4.5] sm:aspect-square lg:aspect-auto lg:h-[clamp(450px,75svh,700px)] rounded-b-[2rem] lg:rounded-[2.5rem] overflow-hidden lg:shadow-[var(--shadow-lift)] border-none lg:border border-ink-900/5">
          <AnimatePresence initial={false}>
            <motion.div
              key={slide.image}
              className="absolute inset-0"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 1, ease: "easeInOut" }}
            >
              <Image
                src={slide.image}
                alt=""
                fill
                priority={index === 0}
                sizes="(max-width: 1024px) 100vw, 50vw"
                className="object-cover object-[75%_center] lg:object-center"
              />
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
