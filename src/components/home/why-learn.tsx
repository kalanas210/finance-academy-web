import Image from "next/image";
import { Award, BadgeCheck, Quote } from "lucide-react";
import { credentials, stats } from "@/lib/content";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";
import { CountUp } from "@/components/ui/count-up";

export function WhyLearn() {
  return (
    <section className="relative overflow-hidden py-16 lg:py-24">
      <div className="bg-dots pointer-events-none absolute right-0 top-24 hidden size-64 opacity-50 lg:block" />

      <div className="container-site">
        <div className="grid items-center gap-12 lg:grid-cols-[.8fr_1.2fr] lg:gap-16">
          {/* Portrait */}
          <Reveal className="relative mx-auto w-full max-w-[21rem] lg:mx-0 lg:max-w-none">
            <div className="absolute -bottom-4 -left-4 right-10 top-10 -z-10 rounded-2xl border border-accent-300/60" />
            <div className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-canvas-2 shadow-[var(--shadow-pop)]">
              <Image
                src="/images/tutor-portrait.png"
                alt="Jayanath Perera, FCPA FCMA CGMA MBA"
                width={1024}
                height={1536}
                sizes="(min-width: 1600px) 520px, (min-width: 1024px) 440px, 336px"
                className="h-full w-full object-cover object-[50%_18%]"
              />
              <div className="absolute inset-x-0 bottom-0 bg-[linear-gradient(180deg,transparent,rgba(4,21,44,.92))] p-6 pt-16">
                <p className="text-xl text-white">Jayanath Perera</p>
                <p className="mt-1 text-[0.7rem] font-semibold uppercase tracking-[0.18em] text-accent-300">
                  FCPA · FCMA · CGMA · MBA
                </p>
              </div>
            </div>

            {/* Floating experience badge */}
            <div className="absolute -right-1 -top-5 flex items-center gap-3 rounded-2xl border border-line-strong bg-white px-4 py-3 shadow-[var(--shadow-lift)] min-[376px]:-right-4 sm:-right-8">
              <span className="grid size-10 place-items-center rounded-xl bg-navy-800 text-accent-300">
                <Award className="size-[18px]" />
              </span>
              <div>
                <p className="text-xl font-semibold leading-none text-ink-900">
                  <CountUp end={20} suffix="+" />
                </p>
                <p className="mt-1.5 text-[0.68rem] font-semibold uppercase tracking-[0.14em] text-ink-400">
                  Years experience
                </p>
              </div>
            </div>
          </Reveal>

          {/* Copy */}
          <div>
            <Reveal>
              <p className="eyebrow">
                <span className="inline-block h-px w-6 bg-brand-400" />
                Why learn with me
              </p>
              <h2 className="mt-4 text-[clamp(1.85rem,3.6vw,2.9rem)] leading-[1.12]">
                Beyond passing exams, coaching that builds{" "}
                <span className="text-brand-600">real understanding</span>.
              </h2>
            </Reveal>

            <Reveal delay={0.08}>
              <div className="mt-5 space-y-3 text-[1.0625rem] leading-relaxed text-ink-500">
                <p>
                  Two decades of international finance leadership, put to work helping students move
                  beyond simply passing exams.
                </p>
                <p>
                  Sessions focus on understanding concepts and solving real business problems,
                  personalised to your syllabus, your pace and your examination requirements.
                </p>
              </div>
            </Reveal>

            <Reveal delay={0.14}>
              <ul className="mt-7 grid gap-x-6 gap-y-2.5 sm:grid-cols-2">
                {credentials.map((c) => (
                  <li key={c} className="flex items-start gap-2.5 text-[0.9375rem] text-ink-700">
                    <BadgeCheck className="mt-0.5 size-[18px] shrink-0 text-brand-500" />
                    <span>{c}</span>
                  </li>
                ))}
              </ul>
            </Reveal>

            <Reveal delay={0.2}>
              <div className="mt-8 flex flex-wrap items-center gap-4">
                <ButtonLink href="/about" variant="outline" size="lg">
                  Meet your tutor <Arrow />
                </ButtonLink>
                <ButtonLink href="/book" variant="primary" size="lg">
                  Book a discovery session <Arrow />
                </ButtonLink>
              </div>
            </Reveal>
          </div>
        </div>

        {/* Stats band */}
        <Reveal delay={0.1} className="mt-16 lg:mt-20">
          <div className="relative overflow-hidden rounded-2xl bg-navy-900 px-6 py-10 sm:px-10">
            <div className="bg-grid absolute inset-0 opacity-50" />
            <Quote className="absolute right-8 top-8 size-16 text-white/[0.04]" />
            <dl className="relative grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
              {stats.map((s) => (
                <div key={s.label} className="border-l border-white/12 pl-5">
                  <dt className="text-[2.4rem] leading-none text-white">
                    <CountUp end={s.value} suffix={s.suffix} />
                  </dt>
                  <dd className="mt-3 text-[0.875rem] leading-snug text-white/55">{s.label}</dd>
                </div>
              ))}
            </dl>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
