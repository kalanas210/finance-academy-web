import type { Metadata } from "next";
import {
  BriefcaseBusiness,
  Download,
  FileText,
  GraduationCap,
  Leaf,
  Lightbulb,
  ListChecks,
  Newspaper,
  NotebookPen,
  Target,
  type LucideIcon,
} from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { CtaBand } from "@/components/home/cta-band";
import { YoutubeIcon } from "@/components/ui/brand-icons";
import { resources } from "@/lib/content";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Resources",
  description:
    "Free study notes, exam tips, accounting articles, CIMA insights, career advice and downloadable templates for commerce and finance students.",
};

const icons: Record<string, LucideIcon> = {
  "notebook-pen": NotebookPen,
  target: Target,
  "file-text": FileText,
  newspaper: Newspaper,
  "graduation-cap": GraduationCap,
  "briefcase-business": BriefcaseBusiness,
  leaf: Leaf,
  lightbulb: Lightbulb,
  "list-checks": ListChecks,
  download: Download,
};

export default function ResourcesPage() {
  return (
    <>
      <PageHero
        breadcrumb="Resources"
        eyebrow="Resources"
        title={
          <>
            Study material that <span className="text-accent-400">actually helps</span>
          </>
        }
        copy="A growing library of notes, technique guides and practice material, written for the way commerce and CIMA papers are actually examined."
      />

      <section className="py-20 lg:py-28">
        <div className="container-site">
          <SectionHeading
            eyebrow="Library"
            title="Browse the collection"
            copy="Everything here is free. New material is added through each academic term."
          />

          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {resources.map((r, i) => {
              const Icon = icons[r.icon];
              const soon = r.status === "Coming soon";
              return (
                <Reveal key={r.title} delay={(i % 3) * 0.06}>
                  <article
                    className={cn(
                      "group relative flex h-full flex-col rounded-2xl border p-7 transition-all duration-500",
                      soon
                        ? "border-dashed border-line-strong bg-canvas-2"
                        : "border-line bg-white hover:-translate-y-1.5 hover:border-brand-200 hover:shadow-[var(--shadow-lift)]",
                    )}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <span
                        className={cn(
                          "grid size-12 place-items-center rounded-xl transition-transform duration-500",
                          soon
                            ? "bg-white text-ink-300 ring-1 ring-line"
                            : "bg-navy-800 text-accent-300 group-hover:scale-105",
                        )}
                      >
                        {Icon ? <Icon className="size-5" /> : <YoutubeIcon className="size-5" />}
                      </span>
                      {soon ? (
                        <span className="rounded-[5px] bg-white px-3 py-1 text-[0.65rem] font-bold uppercase tracking-[0.12em] text-ink-400 ring-1 ring-line">
                          Coming soon
                        </span>
                      ) : null}
                    </div>

                    <h3 className="mt-6 text-[1.15rem]">{r.title}</h3>
                    <p className="mt-2.5 flex-1 text-[0.9375rem] leading-relaxed text-ink-500">
                      {r.copy}
                    </p>

                    {!soon ? (
                      <p className="mt-6 inline-flex items-center gap-2 text-[0.85rem] font-semibold text-brand-600">
                        Available on request
                        <svg
                          viewBox="0 0 16 16"
                          aria-hidden
                          className="size-3.5 transition-transform duration-300 group-hover:translate-x-1"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M2.5 8h11M9 3.5 13.5 8 9 12.5" />
                        </svg>
                      </p>
                    ) : null}
                  </article>
                </Reveal>
              );
            })}
          </div>

          <Reveal delay={0.12}>
            <div className="mt-12 rounded-2xl border border-line bg-white p-7 text-center sm:p-10">
              <h3 className="text-[1.3rem]">Looking for something specific?</h3>
              <p className="mx-auto mt-3 max-w-xl text-[0.9375rem] leading-relaxed text-ink-500">
                Notes and practice sets are prepared to match individual syllabi. Tell me your paper
                and I will send what is relevant, including material not listed here yet.
              </p>
            </div>
          </Reveal>
        </div>
      </section>

      <CtaBand />
    </>
  );
}
