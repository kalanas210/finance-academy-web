"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { heroSlides } from "@/lib/content";
import { Arrow, ButtonLink } from "@/components/ui/button";

const AUTOPLAY_MS = 7000;

export function Hero() {
  const [index, setIndex] = useState(0);
  const reduce = useReducedMotion();

  /* A reader who has asked for reduced motion keeps the first slide, rather
     than a full-bleed photograph that changes under them every seven seconds. */
  useEffect(() => {
    if (reduce) return;
    const t = window.setInterval(() => setIndex((i) => (i + 1) % heroSlides.length), AUTOPLAY_MS);
    return () => window.clearInterval(t);
  }, [reduce]);

  const slide = heroSlides[index];

  return (
    <section className="hero-min relative isolate flex flex-col overflow-hidden bg-navy-900 pt-[76px] lg:pt-[124px]">
      <div className="absolute inset-0 -z-10">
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
              priority
              sizes="100vw"
              className="object-cover object-center"
            />
          </motion.div>
        </AnimatePresence>

        {/* Weighted to the left so the copy stays legible and the right of the
            photograph, where the subjects are, is left uncovered. */}
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(4,16,38,.97)_0%,rgba(6,28,66,.9)_45%,rgba(4,16,38,.72)_100%)] lg:bg-[linear-gradient(90deg,rgba(4,16,38,.97)_0%,rgba(6,28,66,.92)_26%,rgba(6,28,66,.6)_50%,rgba(4,16,38,.12)_78%)]" />
        <div className="absolute inset-0 bg-[linear-gradient(0deg,rgba(4,16,38,.6),transparent_38%)]" />
      </div>

      <div className="container-site flex flex-1 flex-col justify-center py-14 lg:py-16">
        <div className="max-w-[46rem]">
          <span className="rule" />

          <div className="mt-6 grid">
            <AnimatePresence initial={false}>
              <motion.div
                key={index}
                className="[grid-area:1/1]"
                initial={{ opacity: 0, y: reduce ? 0 : 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: reduce ? 0 : -12 }}
                transition={{ duration: 0.55, ease: [0.16, 1, 0.3, 1] }}
              >
                <p className="eyebrow eyebrow-onDark">{slide.eyebrow}</p>

                <h1 className="mt-5 text-[clamp(1.9rem,7.5vw,2.2rem)] text-white sm:text-[clamp(2.2rem,4.6vw,3.75rem)]">
                  {slide.title} <span className="text-accent-300">{slide.accent}</span>
                </h1>

                <p className="mt-6 max-w-[36rem] text-[1.0625rem] leading-relaxed text-white/75 sm:text-[1.15rem]">
                  {slide.copy}
                </p>
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="mt-9 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
            <ButtonLink href="/book" size="lg" className="sm:min-w-[248px] sm:justify-between">
              Book Your First Session <Arrow />
            </ButtonLink>
            <ButtonLink
              href="/courses"
              variant="secondary"
              size="lg"
              className="sm:min-w-[208px] sm:justify-between"
            >
              Explore Courses <Arrow />
            </ButtonLink>
          </div>

        </div>
      </div>

    </section>
  );
}
