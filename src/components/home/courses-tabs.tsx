"use client";

import { useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowUpRight } from "lucide-react";
import { courseGroups } from "@/lib/content";
import { SectionHeading } from "@/components/ui/section-heading";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { cn } from "@/lib/utils";

export function CoursesTabs() {
  const [active, setActive] = useState<(typeof courseGroups)[number]["id"]>(courseGroups[0].id);
  const group = courseGroups.find((g) => g.id === active) ?? courseGroups[0];

  return (
    <section id="courses" className="relative bg-canvas py-20 lg:py-28">
      {/* Soft background glow to contrast with cards */}
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--color-brand-50)_0%,_transparent_70%)] opacity-70 pointer-events-none" />

      <div className="container-site relative z-10">
        <div className="flex flex-col items-center text-center">
          <SectionHeading
            align="center"
            title={
              <>
                Coaching built around <br className="hidden sm:block" />
                <span className="text-pine-700">your syllabus</span>
              </>
            }
            copy="School commerce subjects, university degrees, the full CIMA pathway and professional development, each delivered one-to-one and mapped to your own course outline."
            className="max-w-3xl"
          />
        </div>

        {/* Tabs */}
        <Reveal delay={0.08} className="mt-10 flex justify-center">
          <div
            role="tablist"
            aria-label="Course categories"
            className="inline-flex flex-wrap justify-center gap-3 p-2 bg-white/40 backdrop-blur-sm rounded-full border border-white/60 shadow-sm"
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
                    "relative shrink-0 rounded-full px-6 py-2.5 text-[0.95rem] font-medium transition-colors duration-200",
                    isActive ? "text-pine-950" : "text-ink-600 hover:text-ink-900"
                  )}
                >
                  {isActive && (
                    <motion.span
                      layoutId="course-tab-pill"
                      className="absolute inset-0 rounded-full bg-accent-400 shadow-sm"
                      transition={{ type: "spring", stiffness: 400, damping: 30 }}
                    />
                  )}
                  <span className="relative z-10">{g.label}</span>
                </button>
              );
            })}
          </div>
        </Reveal>

        {/* Cards Panel */}
        <div className="mt-12 min-h-[450px]">
          <AnimatePresence mode="wait">
            <motion.div
              key={group.id}
              initial={{ opacity: 0, y: 20, filter: "blur(4px)" }}
              animate={{ opacity: 1, y: 0, filter: "blur(0px)" }}
              exit={{ opacity: 0, y: -20, filter: "blur(4px)" }}
              transition={{ duration: 0.4, ease: [0.16, 1, 0.3, 1] }}
            >
              {/* Group description */}
              <div className="text-center mb-10 max-w-2xl mx-auto">
                <span className="inline-block px-3 py-1 bg-brand-100 text-brand-700 rounded-full text-xs font-bold uppercase tracking-wider mb-3">
                  {group.tagline}
                </span>
                <p className="text-[1.05rem] text-ink-600 leading-relaxed">
                  {group.blurb}
                </p>
              </div>

              {/* 3 Columns as Floating Cards */}
              <div className="grid gap-6 md:grid-cols-3">
                {group.columns.map((col, idx) => {
                  return (
                    <div 
                      key={col.heading} 
                      className="group relative flex flex-col rounded-3xl bg-white p-8 shadow-[var(--shadow-card)] border border-line transition-all duration-300 hover:shadow-[var(--shadow-lift)] hover:-translate-y-1"
                    >
                      <div className="flex items-start justify-between mb-6">
                        <h3 className="font-sans text-[1.2rem] font-semibold text-pine-900 leading-tight">
                          {col.heading}
                        </h3>
                      </div>
                      
                      <ul className="space-y-3.5 flex-1">
                        {col.items.map((item) => (
                          <li
                            key={item}
                            className="flex items-start gap-3 text-[0.95rem] text-ink-700 leading-snug"
                          >
                            <span className="mt-[6px] size-2 shrink-0 rounded-full bg-accent-400" />
                            {item}
                          </li>
                        ))}
                      </ul>
                    </div>
                  );
                })}
              </div>

              <div className="mt-12 flex flex-col sm:flex-row items-center justify-center gap-6">
                <p className="text-sm text-ink-500 font-medium">
                  Not sure which pathway fits? Start with a free discovery session.
                </p>
                <div className="flex gap-4">
                  <ButtonLink href="/courses" variant="outline" size="sm">
                    View all courses
                  </ButtonLink>
                  <ButtonLink href="/teachers" size="sm">
                    Book now <ArrowUpRight className="size-4" />
                  </ButtonLink>
                </div>
              </div>
            </motion.div>
          </AnimatePresence>
        </div>
      </div>
    </section>
  );
}
