import type { Metadata } from "next";
import Image from "next/image";
import { BadgeCheck, Building2, GraduationCap, Landmark, Leaf, Users } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { CtaBand } from "@/components/home/cta-band";
import { aboutParagraphs, credentials, studentValues } from "@/lib/content";
import { site } from "@/lib/site";

export const metadata: Metadata = {
  title: "About Jayanath Perera",
  description:
    "FCPA, FCMA, CGMA and MBA (Distinction) with more than 20 years of international finance leadership, and two decades of mentoring commerce and CIMA students.",
};

const expertise = [
  { icon: Landmark, title: "Accounting & Finance", copy: "Financial and management accounting, corporate finance, reporting and controls." },
  { icon: Building2, title: "Business Operations", copy: "Planning, commercial analysis and operational decision support in multinationals." },
  { icon: Leaf, title: "Sustainability & Governance", copy: "Corporate sustainability reporting, ESG and governance frameworks." },
  { icon: Users, title: "Leadership & Mentoring", copy: "Team leadership, stakeholder management and coaching finance professionals." },
];

export default function AboutPage() {
  return (
    <>
      <PageHero
        breadcrumb="About"
        eyebrow="Meet your tutor"
        title={
          <>
            Jayanath Perera, <span className="text-accent-400">FCPA, FCMA, CGMA, MBA</span>
          </>
        }
        copy="An international finance professional with over two decades of experience in accounting, finance, business operations, sustainability, governance and corporate leadership."
      />

      {/* Bio */}
      <section className="py-20 lg:py-28">
        <div className="container-site">
          <div className="grid gap-14 lg:grid-cols-[.85fr_1.15fr] lg:gap-20">
            <Reveal className="pin-tall relative mx-auto w-full max-w-sm lg:mx-0 lg:max-w-none lg:self-start">
              <div className="absolute -left-4 -top-4 bottom-8 right-8 -z-10 rounded-2xl border border-accent-300/60" />
              <div className="relative aspect-[4/5] overflow-hidden rounded-2xl shadow-[var(--shadow-pop)]">
                <Image
                  src="/images/tutor-portrait.png"
                  alt="Jayanath Perera"
                  width={1024}
                  height={1536}
                  sizes="(min-width: 1600px) 480px, (min-width: 1024px) 400px, 384px"
                  className="h-full w-full object-cover object-[50%_18%]"
                />
              </div>
              <div className="mt-6 rounded-2xl border border-line bg-white p-5">
                <p className="text-lg text-ink-900">{site.tutor}</p>
                <p className="mt-1.5 text-[0.72rem] font-semibold uppercase tracking-[0.16em] text-brand-600">
                  {site.credentials}
                </p>
                <p className="mt-4 text-[0.85rem] leading-relaxed text-ink-500">
                  Based in {site.location}. Teaching online across New Zealand, Australia and Sri
                  Lanka.
                </p>
                <ButtonLink href="/book" size="sm" className="mt-5 w-full">
                  Book a discovery session <Arrow />
                </ButtonLink>
              </div>
            </Reveal>

            <div>
              <SectionHeading
                eyebrow="My approach"
                title={
                  <>
                    Practical business examples beat{" "}
                    <span className="text-brand-600">memorised theory</span>
                  </>
                }
              />
              <Reveal delay={0.08}>
                <div className="mt-6 space-y-5 text-[1.0625rem] leading-relaxed text-ink-500">
                  {aboutParagraphs.map((p) => (
                    <p key={p}>{p}</p>
                  ))}
                </div>
              </Reveal>

              <Reveal delay={0.14}>
                <div className="mt-10 rounded-2xl border border-line bg-white p-7">
                  <p className="flex items-center gap-2.5 text-[0.7rem] font-bold uppercase tracking-[0.18em] text-ink-400">
                    <GraduationCap className="size-4 text-brand-500" />
                    Qualifications & standing
                  </p>
                  <ul className="mt-6 grid gap-x-6 gap-y-3.5 sm:grid-cols-2">
                    {credentials.map((c) => (
                      <li key={c} className="flex items-start gap-2.5 text-[0.9375rem] text-ink-800">
                        <BadgeCheck className="mt-0.5 size-[18px] shrink-0 text-brand-500" />
                        {c}
                      </li>
                    ))}
                  </ul>
                </div>
              </Reveal>

              <div className="mt-10 grid gap-4 sm:grid-cols-2">
                {expertise.map((e, i) => (
                  <Reveal key={e.title} delay={0.06 * i}>
                    <div className="h-full rounded-2xl border border-line bg-canvas p-6">
                      <span className="grid size-11 place-items-center rounded-xl bg-navy-800 text-accent-300">
                        <e.icon className="size-[18px]" />
                      </span>
                      <h3 className="mt-5 text-[1.1rem]">{e.title}</h3>
                      <p className="mt-2 text-[0.9rem] leading-relaxed text-ink-500">{e.copy}</p>
                    </div>
                  </Reveal>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* What students value */}
      <section className="bg-white py-20 lg:py-28">
        <div className="container-site">
          <SectionHeading
            align="center"
            eyebrow="What students value"
            title={
              <>
                The parts students mention <span className="text-brand-600">most often</span>
              </>
            }
          />
          <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {studentValues.map((v, i) => (
              <Reveal key={v.title} delay={i * 0.06}>
                <div className="h-full rounded-2xl border border-line bg-canvas p-7">
                  <span className="text-[2rem] leading-none text-brand-200">
                    {String(i + 1).padStart(2, "0")}
                  </span>
                  <h3 className="mt-4 text-[1.15rem]">{v.title}</h3>
                  <p className="mt-2.5 text-[0.9375rem] leading-relaxed text-ink-500">{v.copy}</p>
                </div>
              </Reveal>
            ))}
          </div>
        </div>
      </section>

      <CtaBand />
    </>
  );
}
