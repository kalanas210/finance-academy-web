import type { Metadata } from "next";
import { Check } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Accordion } from "@/components/ui/accordion";
import { CtaBand } from "@/components/home/cta-band";
import { PackageCard } from "@/components/packages/package-card";
import { courseGroups, faqs, learningInclusions } from "@/lib/content";
import { packageGroups, packages } from "@/lib/packages";

export const metadata: Metadata = {
  title: "Courses",
  description:
    "University commerce subjects, the complete CIMA pathway from Certificate to Strategic level, case study preparation and professional development coaching.",
};

export default function CoursesPage() {
  return (
    <>
      <PageHero
        breadcrumb="Courses"
        eyebrow="Courses"
        title={
          <>
            Everything covered, <span className="text-accent-400">one-to-one</span>
          </>
        }
        copy="Coaching is mapped to your own course outline and assessment format, not to a fixed syllabus everyone has to fit into."
      >
        <div className="mt-10 flex flex-wrap gap-3">
          {courseGroups.map((g) => (
            <a
              key={g.id}
              href={`#${g.id}`}
              className="rounded-[5px] border border-white/20 bg-white/5 px-5 py-2.5 text-[0.85rem] font-medium text-white/80 backdrop-blur-sm transition hover:border-accent-400 hover:bg-accent-500 hover:text-navy-950"
            >
              {g.label}
            </a>
          ))}
        </div>
      </PageHero>

      {/* Course groups */}
      {courseGroups.map((group, gi) => (
        <section
          key={group.id}
          id={group.id}
          className={gi % 2 === 0 ? "py-20 lg:py-24" : "bg-white py-20 lg:py-24"}
        >
          <div className="container-site">
            <SectionHeading
              eyebrow={group.tagline}
              title={group.label}
              copy={group.blurb}
            />

            <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
              {group.columns.map((col, i) => (
                <Reveal key={col.heading} delay={i * 0.07}>
                  <div
                    className={`h-full rounded-2xl border border-line p-7 ${gi % 2 === 0 ? "bg-white" : "bg-canvas"}`}
                  >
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
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      ))}

      {/* Every session includes */}
      <section className="relative overflow-hidden bg-navy-900 py-20 lg:py-24">
        <div className="bg-grid absolute inset-0 opacity-50" />
        <div className="container-site relative">
          <SectionHeading
            align="center"
            tone="dark"
            eyebrow="Every session includes"
            title={
              <>
                Nine things in <span className="text-accent-400">every</span> lesson
              </>
            }
          />
          <div className="mx-auto mt-12 grid max-w-4xl gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {learningInclusions.map((item, i) => (
              <Reveal key={item} delay={i * 0.04}>
                <div className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3.5 text-[0.9rem] text-white/85">
                  <span className="grid size-5 shrink-0 place-items-center rounded-full bg-accent-500/20 text-accent-300">
                    <Check className="size-3" strokeWidth={3} />
                  </span>
                  {item}
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      {/* Packages */}
      <section id="packages" className="py-20 lg:py-28">
        <div className="container-site">
          <SectionHeading
            align="center"
            eyebrow="Pricing"
            title={
              <>
                Choose the block that fits <span className="text-brand-600">your term</span>
              </>
            }
            copy="All prices in Sri Lankan Rupees. Payment is handled securely through PayHere."
          />

          {packageGroups.map((group) => (
            <div key={group.id} className="mt-14">
              <div className="flex flex-wrap items-baseline justify-between gap-3">
                <h3 className="font-sans text-[0.7rem] font-bold uppercase tracking-[0.18em] text-ink-400">
                  {group.label}
                </h3>
                <p className="text-[0.875rem] text-ink-500">{group.copy}</p>
              </div>
              <div className="mt-6 grid gap-5 sm:grid-cols-2 xl:grid-cols-4">
                {packages
                  .filter((p) => p.group === group.id)
                  .map((p, i) => (
                    <Reveal key={p.id} delay={i * 0.05} className="h-full">
                      <PackageCard pkg={p} />
                    </Reveal>
                  ))}
              </div>
            </div>
          ))}

          <Reveal delay={0.1}>
            <div className="mt-12 flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
              <ButtonLink href="/book" size="lg">
                Book a session <Arrow />
              </ButtonLink>
              <ButtonLink href="/contact" variant="outline" size="lg">
                Ask about a custom plan
              </ButtonLink>
            </div>
          </Reveal>
        </div>
      </section>

      {/* FAQ */}
      <section className="bg-canvas-2 py-20 lg:py-24">
        <div className="container-site">
          <SectionHeading align="center" eyebrow="Questions" title="Before you book" />
          <Reveal delay={0.08} className="mx-auto mt-12 max-w-3xl">
            <div className="rounded-2xl border border-line bg-white px-6 shadow-[var(--shadow-card)] sm:px-8">
              <Accordion items={faqs} />
            </div>
          </Reveal>
        </div>
      </section>

      <CtaBand />
    </>
  );
}
