import Image from "next/image";
import { regions } from "@/lib/site";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";

export function CtaBand() {
  return (
    <section className="pb-16 lg:pb-24 pt-8">
      <div className="container-site">
        <Reveal>
          <div className="relative overflow-hidden rounded-[2.5rem] bg-brand-800 px-6 py-16 lg:py-24 text-center shadow-[var(--shadow-pop)] ring-1 ring-white/10">
            <div className="bg-grid absolute inset-0 opacity-40 mix-blend-overlay" />
            
            <div className="relative z-10 mx-auto max-w-3xl">
              <p className="eyebrow eyebrow-onDark justify-center text-accent-300 tracking-wide uppercase text-[0.8rem]">Start your learning journey</p>
              <h2 className="mt-6 text-[clamp(2rem,4vw,3.25rem)] leading-[1.1] text-white font-sans tracking-tight">
                Your coaching programme, designed around{" "}
                <span className="text-accent-400">your goals</span>.
              </h2>
              <p className="mx-auto mt-6 max-w-2xl text-[1.1rem] leading-relaxed text-white/70">
                Whether you need help understanding difficult concepts, preparing for examinations,
                completing assignments or developing professional skills, let&apos;s start with a
                conversation.
              </p>

              <div className="mt-10 flex flex-col items-center gap-4 sm:flex-row sm:justify-center">
                <ButtonLink href="/teachers" variant="primary" size="lg">
                  Book a discovery session <Arrow />
                </ButtonLink>
                <ButtonLink href="/courses" variant="light" size="lg">
                  View courses
                </ButtonLink>
              </div>

              <div className="mt-14 flex flex-wrap items-center justify-center gap-x-8 gap-y-4 border-t border-white/10 pt-8">
                <span className="text-[0.85rem] font-bold text-white/40 uppercase tracking-wider">Teaching students in</span>
                {regions.map((r) => (
                  <span key={r.name} className="flex items-center gap-2.5 text-[0.95rem] font-medium text-white/90">
                    <Image
                      src={r.flag}
                      alt=""
                      width={24}
                      height={17}
                      className="h-[18px] w-[26px] rounded-[3px] object-cover ring-1 ring-white/20 shadow-sm"
                    />
                    {r.name}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </Reveal>
      </div>
    </section>
  );
}
