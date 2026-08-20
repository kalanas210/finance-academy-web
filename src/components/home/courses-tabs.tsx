"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ArrowUpRight, Check } from "lucide-react";
import { courseGroups } from "@/lib/content";
import { SectionHeading } from "@/components/ui/section-heading";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { cn } from "@/lib/utils";

export function CoursesTabs() {
  const [active, setActive] = useState<(typeof courseGroups)[number]["id"]>(courseGroups[0].id);
  const group = courseGroups.find((g) => g.id === active) ?? courseGroups[0];

  return (
    <section id="courses" className="relative bg-white py-20 lg:py-28">
      <div className="container-site">
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <SectionHeading
            eyebrow="Courses"
            title={
              <>
                Coaching built around <span className="text-brand-600">your syllabus</span>
              </>
            }
            copy="University commerce subjects, the full CIMA pathway and professional development, each delivered one-to-one and mapped to your own course outline."
          />
          <Reveal delay={0.1}>
            <ButtonLink href="/courses" variant="outline" size="lg">
              View full course list <Arrow />
            </ButtonLink>
          </Reveal>
        </div>

        {/* Tabs */}
        <Reveal delay={0.08} className="mt-12">
          <div
            role="tablist"
            aria-label="Course categories"
            className="-mx-1 flex flex-wrap gap-2 px-1 pb-1"
          >
            {courseGroups.map((g) => {
              const isActive = g.id === active;
              return (
                <button
                  key={g.id}
                  role="tab"
                  aria-selected={isActive}
                  onClick={() => setActive(g.id)}
                  className={cn(
                    "relative shrink-0 rounded-[5px] px-5 py-3 text-sm font-semibold transition-colors duration-200",
                    isActive ? "text-white" : "text-ink-500 hover:text-ink-900",
                  )}
                >
                  {isActive ? (
                    <motion.span
                      layoutId="course-tab"
                      className="absolute inset-0 rounded-full bg-navy-800"
                      transition={{ type: "spring", stiffness: 380, damping: 34 }}
                    />
                  ) : (
                    <span className="absolute inset-0 rounded-full border border-line" />
                  )}
                  <span className="relative">{g.label}</span>
                </button>
              );
            })}
          </div>
        </Reveal>

        {/* Panel */}
        <Reveal delay={0.12} className="mt-6">
          <div className="overflow-hidden rounded-2xl border border-line bg-canvas shadow-[var(--shadow-card)]">
            <AnimatePresence mode="wait">
              <motion.div
                key={group.id}
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -10 }}
                transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              >
                <div className="border-b border-line bg-white px-6 py-7 sm:px-9">
                  <p className="text-[0.7rem] font-semibold uppercase tracking-[0.18em] text-brand-600">
                    {group.tagline}
                  </p>
                  <p className="mt-3 max-w-3xl text-[1.0625rem] leading-relaxed text-ink-700">
                    {group.blurb}
                  </p>
                </div>

                <div className="grid divide-y divide-line lg:grid-cols-3 lg:divide-x lg:divide-y-0">
                  {group.columns.map((col) => (
                    <div key={col.heading} className="px-6 py-8 sm:px-9">
                      <h3 className="font-sans text-[0.7rem] font-bold uppercase tracking-[0.18em] text-ink-400">
                        {col.heading}
                      </h3>
                      <ul className="mt-5 space-y-3">
                        {col.items.map((item) => (
                          <li
                            key={item}
                            className="flex items-start gap-2.5 text-[0.9375rem] text-ink-800"
                          >
                            <span className="mt-[3px] grid size-4 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-700">
                              <Check className="size-2.5" strokeWidth={3.5} />
                            </span>
                            {item}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col gap-4 border-t border-line bg-white px-6 py-6 sm:flex-row sm:items-center sm:justify-between sm:px-9">
                  <p className="text-sm text-ink-500">
                    Not sure which pathway fits? Start with a free 30-minute discovery session.
                  </p>
                  <ButtonLink href="/book" size="sm">
                    Book now <ArrowUpRight className="size-4" />
                  </ButtonLink>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
