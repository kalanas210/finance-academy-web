import type { Metadata } from "next";
import Link from "next/link";
import { FileCheck2, GraduationCap, ShieldCheck } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { Empty } from "@/components/ui/panel";
import { CtaBand } from "@/components/home/cta-band";
import { TeacherCard } from "@/components/teachers/teacher-card";
import { TeacherFilters } from "@/components/teachers/teacher-filters";
import { browseTeachers, filterFacets } from "@/lib/teacher-queries";
import { cn } from "@/lib/utils";

export const metadata: Metadata = {
  title: "Our teachers",
  description:
    "Browse verified Lemon Learning teachers by subject, curriculum and language. Every teacher has had their identity, qualifications and safety checks confirmed before their profile went live.",
  alternates: { canonical: "/teachers" },
};

/** What we check on every applicant, in the order the wizard asks for it. */
const checks = [
  {
    icon: ShieldCheck,
    title: "Identity confirmed",
    copy: "Photo identification, plus a photo of the teacher holding it, so we can see the document belongs to the person applying.",
  },
  {
    icon: GraduationCap,
    title: "Qualifications on file",
    copy: "A degree, teaching qualification or professional membership in the subject they have asked to teach.",
  },
  {
    icon: FileCheck2,
    title: "A safety check for their country",
    copy: "A New Zealand Police vet or practising certificate, an Australian Working With Children Check, or a police clearance certificate.",
  },
] as const;

type SearchParams = {
  subject?: string;
  curriculum?: string;
  language?: string;
  q?: string;
};

export default async function TeachersPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;

  /* An empty select posts as "", which is a filter nobody asked for. Trim it
     back to undefined so the query builds the same WHERE clause it would for
     a bare /teachers. */
  const filters = {
    subject: params.subject?.trim() || undefined,
    curriculum: params.curriculum?.trim() || undefined,
    language: params.language?.trim() || undefined,
    q: params.q?.trim() || undefined,
  };
  const filtered = Boolean(filters.subject || filters.curriculum || filters.language || filters.q);

  const [teachers, facets] = await Promise.all([browseTeachers(filters), filterFacets()]);

  const showFilters =
    filtered ||
    facets.subjects.length > 0 ||
    facets.curricula.length > 0 ||
    facets.languages.length > 0;

  return (
    <>
      <PageHero
        breadcrumb="Teachers"
        eyebrow="Our teachers"
        title={
          <>
            Find the <span className="mark-lemon">right teacher</span> for you
          </>
        }
        copy="Every teacher here has had their identity, qualifications and safety checks confirmed by us before their profile went live. Search by subject, by curriculum, or by the language you would rather learn in."
      />

      <section className="py-20 lg:py-28">
        <div className="container-site">
          {showFilters ? (
            <Reveal>
              <TeacherFilters facets={facets} active={filters} />
            </Reveal>
          ) : null}

          {teachers.length > 0 ? (
            <>
              <p className={cn("text-[0.875rem] text-ink-500", showFilters && "mt-8")}>
                {teachers.length === 1 ? "1 teacher" : `${teachers.length} teachers`}
                {filtered ? " matching your search" : ""}
              </p>

              <div className="mt-6 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                {teachers.map((teacher, i) => (
                  <Reveal key={teacher.id} delay={i * 0.06} className="h-full">
                    <TeacherCard teacher={teacher} />
                  </Reveal>
                ))}
              </div>
            </>
          ) : (
            <div className={cn(showFilters && "mt-8")}>
              <Empty>
                {filtered ? (
                  <>
                    No teachers match that search yet.{" "}
                    <Link
                      href="/teachers"
                      className="font-semibold text-brand-700 underline underline-offset-4 hover:text-brand-600"
                    >
                      Clear the filters
                    </Link>{" "}
                    to see everyone.
                  </>
                ) : (
                  "Our first teachers are going through verification now. Their profiles appear here as soon as they are approved."
                )}
              </Empty>
            </div>
          )}
        </div>
      </section>

      <section className="bg-white py-20 lg:py-24">
        <div className="container-site">
          <SectionHeading
            align="center"
            eyebrow="How we verify"
            title={
              <>
                Checked before they ever meet a <span className="text-brand-600">student</span>
              </>
            }
            copy="Nobody teaches on Lemon Learning until a real person has read their documents. Teachers under eighteen cannot apply at all."
          />

          <div className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {checks.map((check, i) => (
              <Reveal key={check.title} delay={i * 0.06} className="h-full">
                <div className="h-full rounded-2xl border border-line bg-canvas p-6 sm:p-7">
                  <span className="grid size-10 place-items-center rounded-xl bg-brand-100 text-brand-700">
                    <check.icon className="size-5" />
                  </span>
                  <h3 className="mt-5 text-[1.15rem] leading-snug">{check.title}</h3>
                  <p className="mt-3 text-[0.9375rem] leading-relaxed text-ink-500">{check.copy}</p>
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
