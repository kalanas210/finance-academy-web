import Image from "next/image";
import { ArrowUpRight, BadgeCheck } from "lucide-react";
import { SectionHeading } from "@/components/ui/section-heading";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { browseTeachers } from "@/lib/teacher-queries";

export async function TeachersPreview() {
  const allTeachers = await browseTeachers({});
  const featured = allTeachers.slice(0, 4);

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
          {featured.map((t, i) => (
            <Reveal key={t.id} delay={i * 0.08} className="h-full">
              <div className="group relative flex h-full flex-col overflow-hidden rounded-2xl bg-white p-5 shadow-[var(--shadow-card)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[var(--shadow-lift)]">
                <div className="relative aspect-[4/5] w-full overflow-hidden rounded-xl bg-pine-900/5">
                  <Image
                    src={t.photoPath ? `/api/uploads/profiles/${t.photoPath.replace("profiles/", "")}` : `/images/avatars/avatar-${(i % 4) + 1}.jpg`}
                    alt={t.displayName}
                    fill
                    className="object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                </div>
                
                <div className="mt-5 flex-1">
                  <h3 className="text-lg font-bold text-pine-950">{t.displayName}</h3>
                  {t.verifiedAt && (
                    <div className="mt-1 flex items-center gap-1.5 text-[0.8rem] font-semibold text-brand-600">
                      <BadgeCheck className="size-4" />
                      <span>Verified</span>
                    </div>
                  )}
                  <p className="mt-2 text-[0.9rem] leading-snug text-ink-500">
                    {t.subjects?.join(", ")}
                  </p>
                </div>

                <div className="mt-6">
                  <ButtonLink href={`/teachers/${t.slug}`} variant="outline" size="sm" className="w-full justify-center">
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
