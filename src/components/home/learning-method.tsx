import Image from "next/image";
import { Check } from "lucide-react";
import { learningInclusions } from "@/lib/content";
import { Reveal } from "@/components/ui/reveal";
import { Arrow, ButtonLink } from "@/components/ui/button";

export function LearningMethod() {
  return (
    <section className="relative overflow-hidden bg-navy-900 py-20 lg:py-28">
      <div className="bg-grid absolute inset-0 opacity-50" />

      <div className="container-site relative">
        <div className="grid items-center gap-14 lg:grid-cols-2 lg:gap-20">
          <div>
            <Reveal>
              <p className="eyebrow eyebrow-onDark">
                <span className="inline-block h-px w-6 bg-accent-400" />
                The learning method
              </p>
              <h2 className="mt-4 text-[clamp(1.85rem,3.6vw,2.9rem)] leading-[1.12] text-white">
                Learning should be{" "}
                <span className="text-accent-400">interactive and practical</span>.
              </h2>
              <p className="mt-5 max-w-lg text-[1.0625rem] leading-relaxed text-white/65">
                No passive lectures and no memorising textbook theory. Every session is a working
                session, we explain, apply, practise and review until the concept genuinely lands.
              </p>
            </Reveal>

            <Reveal delay={0.1}>
              <ul className="mt-9 grid gap-x-5 gap-y-3 sm:grid-cols-2">
                {learningInclusions.map((item) => (
                  <li
                    key={item}
                    className="flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] px-4 py-3 text-[0.9rem] text-white/85 transition hover:border-accent-400/40 hover:bg-white/[0.07]"
                  >
                    <span className="grid size-5 shrink-0 place-items-center rounded-full bg-accent-500/20 text-accent-300">
                      <Check className="size-3" strokeWidth={3} />
                    </span>
                    {item}
                  </li>
                ))}
              </ul>
            </Reveal>

            <Reveal delay={0.16}>
              <div className="mt-9">
                <ButtonLink href="/book" variant="primary" size="lg">
                  Start with a free session <Arrow />
                </ButtonLink>
              </div>
            </Reveal>
          </div>

          <Reveal delay={0.12} className="relative">
            <div className="relative overflow-hidden rounded-2xl border border-white/12 shadow-[var(--shadow-pop)]">
              <Image
                src="/images/hero-office-v2.png"
                alt="Online one-to-one coaching session"
                width={1600}
                height={900}
                sizes="(max-width: 1024px) 92vw, 560px"
                className="h-full w-full object-cover"
              />
              <div className="absolute inset-0 bg-[linear-gradient(180deg,transparent_40%,rgba(4,21,44,.85))]" />
              <div className="absolute inset-x-0 bottom-0 p-6">
                <p className="text-lg text-white">Every lesson is a working session</p>
                <p className="mt-1.5 text-sm text-white/60">
                  Concept → real business example → practice → feedback
                </p>
              </div>
            </div>

            <div className="mt-4 flex items-center justify-between gap-4 border border-white/12 bg-white/[0.04] px-5 py-4">
              <p className="text-[0.65rem] font-bold uppercase tracking-[0.18em] text-white/45">
                Session format
              </p>
              <p className="text-[0.95rem] font-semibold text-white">60 to 90 minutes, live</p>
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
