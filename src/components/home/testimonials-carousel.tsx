"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { ArrowLeft, ArrowRight, Quote, Star } from "lucide-react";
import { testimonials } from "@/lib/content";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function usePerView() {
  const [perView, setPerView] = useState(1);
  useEffect(() => {
    // Kept on the Tailwind steps so the carousel changes at the same widths
    // as every other grid on the page.
    const md = window.matchMedia("(min-width: 768px)");
    const lg = window.matchMedia("(min-width: 1280px)");
    const update = () => setPerView(lg.matches ? 3 : md.matches ? 2 : 1);
    update();
    md.addEventListener("change", update);
    lg.addEventListener("change", update);
    return () => {
      md.removeEventListener("change", update);
      lg.removeEventListener("change", update);
    };
  }, []);
  return perView;
}

export function TestimonialsCarousel() {
  const perView = usePerView();
  const [rawIndex, setIndex] = useState(0);
  const [paused, setPaused] = useState(false);
  /* A touch reader has no hover to pause with, so the first deliberate touch
     stops the autoplay for good and leaves them in control. */
  const [stopped, setStopped] = useState(false);
  const reduce = useReducedMotion();
  const dragStart = useRef<number | null>(null);

  const maxIndex = Math.max(0, testimonials.length - perView);
  // perView shrinks on resize, so the raw index can fall out of range.
  const index = Math.min(rawIndex, maxIndex);

  const next = useCallback(() => setIndex((i) => (i >= maxIndex ? 0 : i + 1)), [maxIndex]);
  const prev = useCallback(() => setIndex((i) => (i <= 0 ? maxIndex : i - 1)), [maxIndex]);

  useEffect(() => {
    if (paused || reduce || stopped) return;
    const t = window.setInterval(next, 5200);
    return () => window.clearInterval(t);
  }, [paused, next, reduce, stopped]);

  const pages = useMemo(() => Array.from({ length: maxIndex + 1 }, (_, i) => i), [maxIndex]);

  return (
    <section className="relative overflow-hidden py-20 lg:py-28">
      <div className="container-site">
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <SectionHeading
            eyebrow="Student testimonials"
            title={
              <>
                Real experiences. <span className="text-brand-600">Meaningful progress.</span>
              </>
            }
            copy="Every student has different goals, challenges and learning styles. Read what students say about their coaching experience."
          />

          <Reveal delay={0.1}>
            <div className="flex items-center gap-3">
              <CarouselButton onClick={prev} label="Previous testimonial">
                <ArrowLeft className="size-4" />
              </CarouselButton>
              <CarouselButton onClick={next} label="Next testimonial">
                <ArrowRight className="size-4" />
              </CarouselButton>
              <ButtonLink href="/testimonials" variant="outline" size="md" className="ml-2">
                Read all <Arrow />
              </ButtonLink>
            </div>
          </Reveal>
        </div>

        {/* Track */}
        <div
          className="mt-12 overflow-hidden"
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => {
            dragStart.current = null;
            setPaused(false);
          }}
          onPointerDown={(e) => {
            dragStart.current = e.clientX;
            setPaused(true);
            if (e.pointerType !== "mouse") setStopped(true);
          }}
          onPointerUp={(e) => {
            if (dragStart.current !== null) {
              const dx = e.clientX - dragStart.current;
              if (Math.abs(dx) > 45) (dx < 0 ? next : prev)();
            }
            dragStart.current = null;
            setPaused(false);
          }}
          /* A vertical pan cancels the pointer without ever firing pointerup,
             which would otherwise leave the carousel paused for good. */
          onPointerCancel={() => {
            dragStart.current = null;
            setPaused(false);
          }}
        >
          <motion.div
            className="-mx-2.5 flex touch-pan-y"
            animate={{ x: `-${index * (100 / perView)}%` }}
            transition={{ duration: reduce ? 0 : 0.65, ease: [0.16, 1, 0.3, 1] }}
          >
            {testimonials.map((t) => (
              /* Widths come from classes, not an inline style, so the server
                 markup already matches what the phone will show. */
              <div key={t.id} className="w-full shrink-0 px-2.5 md:w-1/2 xl:w-1/3">
                <article className="group flex h-full min-w-0 flex-col rounded-2xl border border-line bg-white p-6 transition-all duration-500 hover:-translate-y-1 hover:border-brand-200 hover:shadow-[var(--shadow-lift)] sm:p-7">
                  <div className="flex items-start justify-between">
                    <Quote className="size-8 shrink-0 text-brand-100 transition-colors duration-500 group-hover:text-brand-200" />
                    <div className="flex gap-0.5">
                      {Array.from({ length: 5 }).map((_, i) => (
                        <Star key={i} className="size-3.5 fill-accent-400 text-accent-400" />
                      ))}
                    </div>
                  </div>

                  <h3 className="mt-5 text-[1.1rem] leading-snug">{t.quote}</h3>
                  <p className="mt-4 flex-1 text-[0.9375rem] leading-relaxed text-ink-500">
                    {t.body}
                  </p>

                  <div className="mt-7 flex items-center gap-3.5 border-t border-line pt-5">
                    <span className="grid size-11 shrink-0 place-items-center rounded-full bg-pine-800 font-sans text-[0.75rem] font-bold tracking-wide text-accent-300">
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
                </article>
              </div>
            ))}
          </motion.div>
        </div>

        {/* Dots */}
        {/* The dot is 6px tall by design, so the button around it carries the
            touch target instead. */}
        <div className="mt-7 flex items-center justify-center">
          {pages.map((p) => (
            <button
              key={p}
              type="button"
              onClick={() => {
                setIndex(p);
                setStopped(true);
              }}
              aria-label={`Go to slide ${p + 1}`}
              className="group grid size-11 place-items-center"
            >
              <span
                className={cn(
                  "block h-1.5 rounded-full transition-all duration-400",
                  p === index ? "w-8 bg-pine-800" : "w-1.5 bg-line-strong group-hover:bg-ink-300",
                )}
              />
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function CarouselButton({
  onClick,
  label,
  children,
}: {
  onClick: () => void;
  label: string;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label}
      className="grid size-12 place-items-center rounded-full border border-line-strong bg-white text-ink-700 transition hover:-translate-y-0.5 hover:border-brand-400 hover:text-brand-700 hover:shadow-[var(--shadow-card)]"
    >
      {children}
    </button>
  );
}
