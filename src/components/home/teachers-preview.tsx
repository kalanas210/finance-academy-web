import Image from "next/image";
import { ArrowUpRight, BadgeCheck } from "lucide-react";
import { SectionHeading } from "@/components/ui/section-heading";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";

const teachers = [
  {
    name: "Sarah Jenkins",
    subject: "CIMA & University Accounting",
  },
  {
    name: "David Chen",
    subject: "Physics, IB Diploma",
  },
  {
    name: "Dr. Aisha Khan",
    subject: "Chemistry, University Level",
  },
  {
    name: "Michael Brown",
    subject: "English Literature, AP",
  },
];

export function TeachersPreview() {
  return (
    <section className="bg-canvas-2 py-20 lg:py-28">
      <div className="container-site">
        <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-end">
          <SectionHeading
            align="left"
            title="Meet our expert teachers"
            copy="Learn from verified professionals who know your syllabus inside out."
          />
          <Reveal delay={0.1}>
            <ButtonLink href="/teachers" variant="primary">
              See all teachers <Arrow />
            </ButtonLink>
          </Reveal>
        </div>

        <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
          {teachers.map((t, i) => (
            <Reveal key={t.name} delay={i * 0.08} className="h-full">
              <div className="group relative flex h-full flex-col overflow-hidden rounded-2xl bg-white p-5 shadow-[var(--shadow-card)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[var(--shadow-lift)]">
                <div className="relative aspect-[4/5] w-full overflow-hidden rounded-xl bg-pine-900/5">
                  {/* Avatar Placeholder since we don't have real photos yet */}
                  <div className="absolute inset-0 flex items-center justify-center text-pine-900/20">
                    <svg className="size-16" fill="currentColor" viewBox="0 0 24 24">
                      <path d="M24 20.993V24H0v-2.996A14.977 14.977 0 0112.004 15c4.904 0 9.26 2.354 11.996 5.993zM16.002 8.999a4 4 0 11-8 0 4 4 0 018 0z" />
                    </svg>
                  </div>
                </div>
                
                <div className="mt-5 flex-1">
                  <h3 className="text-lg font-bold text-pine-950">{t.name}</h3>
                  <div className="mt-1 flex items-center gap-1.5 text-[0.8rem] font-semibold text-brand-600">
                    <BadgeCheck className="size-4" />
                    <span>Verified</span>
                  </div>
                  <p className="mt-2 text-[0.9rem] leading-snug text-ink-500">
                    {t.subject}
                  </p>
                </div>

                <div className="mt-6">
                  <ButtonLink href="/teachers" variant="outline" size="sm" className="w-full justify-center">
                    Book session
                  </ButtonLink>
                </div>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
