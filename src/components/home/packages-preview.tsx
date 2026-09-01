import { Check } from "lucide-react";
import Image from "next/image";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { Arrow, ButtonLink } from "@/components/ui/button";
import type { RegionId } from "@/lib/regions";
import { getDb } from "@/lib/db";
import { gigs, teacherProfiles } from "@/lib/db/schema";
import { and, eq, desc } from "drizzle-orm";

const gradients = [
  "bg-gradient-to-br from-indigo-500 to-purple-600",
  "bg-gradient-to-br from-blue-400 to-cyan-500",
  "bg-gradient-to-br from-teal-400 to-emerald-500",
];

export async function PackagesPreview({ region }: { region?: RegionId }) {
  const db = getDb();
  if (!db) return null;

  // Fetch 3 live gigs with their teacher profiles
  const featured = await db
    .select({
      gig: gigs,
      teacher: teacherProfiles,
    })
    .from(gigs)
    .innerJoin(teacherProfiles, eq(gigs.teacherProfileId, teacherProfiles.id))
    .where(and(eq(gigs.status, "live"), eq(teacherProfiles.status, "approved")))
    .limit(3);

  if (featured.length === 0) return null;

  return (
    <section id="packages" className="bg-white py-20 lg:py-28">
      <div className="container-site">
        <div className="flex flex-col items-start justify-between gap-6 sm:flex-row sm:items-end">
          <SectionHeading
            align="left"
            title="Popular Learning Packages"
            copy="Explore our top academic programs, designed for specific goals and outcomes."
          />
          <Reveal delay={0.1}>
            <ButtonLink href="/courses" variant="outline">
              See all packages <Arrow />
            </ButtonLink>
          </Reveal>
        </div>

        <div className="mt-14 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {featured.map(({ gig, teacher }, i) => {
            return (
              <Reveal key={gig.id} delay={i * 0.08} className="h-full">
                <div className="group relative flex h-full flex-col overflow-hidden rounded-[1.25rem] bg-white shadow-[var(--shadow-card)] ring-1 ring-line transition-all duration-300 hover:-translate-y-1 hover:shadow-[var(--shadow-lift)]">
                  {/* Abstract Gradient Banner */}
                  <div className={`h-36 w-full ${gradients[i % gradients.length]} relative overflow-hidden`}>
                    <div className="absolute inset-0 bg-white/10 opacity-0 transition-opacity group-hover:opacity-100" />
                  </div>
                  
                  <div className="flex flex-1 flex-col p-7">
                    <h3 className="text-[1.35rem] font-bold leading-tight text-pine-950">
                      {gig.title}
                    </h3>
                    <p className="mt-3 text-[0.95rem] leading-relaxed text-ink-600 line-clamp-2">
                      {gig.description || "Join this comprehensive course."}
                    </p>
                    
                    <ul className="mt-6 space-y-3 flex-1">
                      <li className="flex items-start gap-2.5 text-[0.9rem] text-ink-700">
                        <span className="mt-1 grid size-4 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600">
                          <Check className="size-2.5" strokeWidth={3} />
                        </span>
                        <span>{gig.subject}</span>
                      </li>
                      <li className="flex items-start gap-2.5 text-[0.9rem] text-ink-700">
                        <span className="mt-1 grid size-4 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600">
                          <Check className="size-2.5" strokeWidth={3} />
                        </span>
                        <span>{gig.durationMinutes} minutes per session</span>
                      </li>
                      {gig.type === "group" && gig.seatCapacity && (
                        <li className="flex items-start gap-2.5 text-[0.9rem] text-ink-700">
                          <span className="mt-1 grid size-4 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600">
                            <Check className="size-2.5" strokeWidth={3} />
                          </span>
                          <span>Small group ({gig.seatCapacity} seats)</span>
                        </li>
                      )}
                    </ul>

                    {/* Teacher Avatar Row */}
                    <div className="mt-8 flex items-center gap-3 border-t border-line pt-5">
                      <div className="relative grid size-10 place-items-center rounded-full bg-pine-900/10 text-pine-900/30 overflow-hidden shrink-0">
                        <Image
                          src={teacher.photoPath ? `/api/uploads/profiles/${teacher.photoPath.replace("profiles/", "")}` : `/images/avatars/avatar-${(i % 4) + 1}.jpg`}
                          alt={teacher.displayName}
                          fill
                          className="object-cover"
                        />
                      </div>
                      <div>
                        <p className="text-[0.9rem] font-bold text-pine-950">{teacher.displayName}</p>
                        <p className="text-[0.8rem] text-ink-500">Taught by {teacher.displayName.split(' ')[0]}</p>
                      </div>
                    </div>

                    <div className="mt-6">
                      <ButtonLink href={`/teachers/${teacher.slug}/${gig.slug}`} variant="outline" className="w-full justify-center">
                        View details
                      </ButtonLink>
                    </div>
                  </div>
                </div>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}
