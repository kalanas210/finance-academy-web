import Image from "next/image";
import { regions } from "@/lib/site";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Reveal } from "@/components/ui/reveal";

export function CtaBand() {
  return (
    <section className="relative overflow-hidden bg-navy-950 py-20 lg:py-28">
      <div className="bg-grid absolute inset-0 opacity-50" />

      <div className="container-site relative">
        <Reveal className="mx-auto max-w-3xl text-center">
          <p className="eyebrow eyebrow-onDark justify-center">
            <span className="inline-block h-px w-6 bg-accent-400" />
            Start your learning journey
          </p>
          <h2 className="mt-5 text-[clamp(2rem,4.2vw,3.25rem)] leading-[1.08] text-white">
            Your coaching programme, designed around{" "}
            <span className="text-accent-400">your goals</span>.
          </h2>
          <p className="mx-auto mt-6 max-w-2xl text-[1.0625rem] leading-relaxed text-white/65">
            Whether you need help understanding difficult concepts, preparing for examinations,
            completing assignments or developing professional skills, let&apos;s start with a
            conversation.
          </p>

          <div className="mt-10 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
            <ButtonLink href="/book" variant="primary" size="lg">
              Book a discovery session <Arrow />
            </ButtonLink>
            <ButtonLink href="/courses" variant="light" size="lg">
              View courses
            </ButtonLink>
          </div>

          <div className="mt-12 flex flex-wrap items-center justify-center gap-x-8 gap-y-4 border-t border-white/10 pt-8">
            <span className="text-[0.7rem] font-semibold uppercase tracking-[0.18em] text-white/35">
              Teaching students in
            </span>
            {regions.map((r) => (
              <span key={r.name} className="flex items-center gap-2 text-sm text-white/70">
                <Image
                  src={r.flag}
                  alt=""
                  width={24}
                  height={17}
                  className="h-4 w-6 rounded-[3px] object-cover ring-1 ring-white/20"
                />
                {r.name}
              </span>
            ))}
          </div>
        </Reveal>
      </div>
    </section>
  );
}
