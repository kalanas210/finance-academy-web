import { Check } from "lucide-react";
import { packages } from "@/lib/packages";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { Arrow, ButtonLink } from "@/components/ui/button";
import type { RegionId } from "@/lib/regions";

const gradients = [
  "bg-gradient-to-br from-indigo-500 to-purple-600",
  "bg-gradient-to-br from-blue-400 to-cyan-500",
  "bg-gradient-to-br from-teal-400 to-emerald-500",
];

const teacherAvatars = [
  { name: "Sarah Jenkins", label: "Taught by Sarah J." },
  { name: "Michael Chen", label: "Taught by Michael C." },
  { name: "Olivia Davis", label: "Taught by Olivia D." },
];

export function PackagesPreview({ region }: { region?: RegionId }) {
  // Use the focus group packages for this section
  const featured = packages.filter((p) => p.group === "focus").slice(0, 3);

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
          {featured.map((p, i) => {
            const avatar = teacherAvatars[i % teacherAvatars.length];
            return (
              <Reveal key={p.id} delay={i * 0.08} className="h-full">
                <div className="group relative flex h-full flex-col overflow-hidden rounded-[1.25rem] bg-white shadow-[var(--shadow-card)] ring-1 ring-line transition-all duration-300 hover:-translate-y-1 hover:shadow-[var(--shadow-lift)]">
                  {/* Abstract Gradient Banner */}
                  <div className={`h-36 w-full ${gradients[i % gradients.length]} relative overflow-hidden`}>
                    <div className="absolute inset-0 bg-white/10 opacity-0 transition-opacity group-hover:opacity-100" />
                  </div>
                  
                  <div className="flex flex-1 flex-col p-7">
                    <h3 className="text-[1.35rem] font-bold leading-tight text-pine-950">
                      {p.name}
                    </h3>
                    <p className="mt-3 text-[0.95rem] leading-relaxed text-ink-600">
                      {p.summary}
                    </p>
                    
                    <ul className="mt-6 space-y-3 flex-1">
                      {p.includes.slice(0, 3).map((item) => (
                        <li key={item} className="flex items-start gap-2.5 text-[0.9rem] text-ink-700">
                          <span className="mt-1 grid size-4 shrink-0 place-items-center rounded-full bg-brand-100 text-brand-600">
                            <Check className="size-2.5" strokeWidth={3} />
                          </span>
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>

                    {/* Teacher Avatar Row */}
                    <div className="mt-8 flex items-center gap-3 border-t border-line pt-5">
                      <div className="grid size-10 place-items-center rounded-full bg-pine-900/10 text-pine-900/30 overflow-hidden shrink-0">
                        <svg className="size-6" fill="currentColor" viewBox="0 0 24 24">
                          <path d="M24 20.993V24H0v-2.996A14.977 14.977 0 0112.004 15c4.904 0 9.26 2.354 11.996 5.993zM16.002 8.999a4 4 0 11-8 0 4 4 0 018 0z" />
                        </svg>
                      </div>
                      <div>
                        <p className="text-[0.9rem] font-bold text-pine-950">{avatar.name}</p>
                        <p className="text-[0.8rem] text-ink-500">{avatar.label}</p>
                      </div>
                    </div>

                    <div className="mt-6">
                      <ButtonLink href={`/courses#${p.id}`} variant="outline" className="w-full justify-center">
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
