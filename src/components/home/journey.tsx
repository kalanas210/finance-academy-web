import { journey } from "@/lib/content";
import { Reveal } from "@/components/ui/reveal";
import { Arrow, ButtonLink } from "@/components/ui/button";

export function Journey() {
  return (
    <section className="relative overflow-hidden bg-canvas-2 py-20 lg:py-28">
      <div className="container-site">
        <div className="grid gap-14 lg:grid-cols-[.85fr_1.15fr] lg:gap-20">
          {/* Sticky heading */}
          <div className="lg:sticky lg:top-28 lg:self-start">
            <Reveal>
              <p className="eyebrow">
                <span className="inline-block h-px w-6 bg-brand-400" />
                Student journey
              </p>
              <h2 className="mt-4 text-[clamp(1.85rem,3.6vw,2.9rem)] leading-[1.12]">
                Six steps from first conversation to{" "}
                <span className="text-brand-600">academic success</span>
              </h2>
              <p className="mt-5 text-[1.0625rem] leading-relaxed text-ink-500">
                A clear, repeatable structure, so you always know what we are working on this week
                and why it matters for your exam.
              </p>
              <div className="mt-8">
                <ButtonLink href="/book" size="lg">
                  Start at step one <Arrow />
                </ButtonLink>
              </div>
            </Reveal>
          </div>

          {/* Timeline */}
          <ol className="relative">
            <span
              aria-hidden
              className="absolute left-[27px] top-3 bottom-3 w-px bg-[linear-gradient(180deg,var(--color-brand-300),var(--color-accent-300),transparent)]"
            />
            {journey.map((s, i) => (
              <Reveal key={s.step} delay={i * 0.06}>
                <li className="group relative flex gap-6 pb-9 last:pb-0">
                  <span className="relative z-10 grid size-14 shrink-0 place-items-center rounded-2xl border border-line bg-white text-lg font-semibold text-navy-800 shadow-[var(--shadow-card)] transition-all duration-500 group-hover:border-brand-300 group-hover:bg-navy-800 group-hover:text-accent-300">
                    {s.step}
                  </span>
                  <div className="pt-1.5">
                    <h3 className="text-[1.2rem]">{s.title}</h3>
                    <p className="mt-2 max-w-lg text-[0.9375rem] leading-relaxed text-ink-500">
                      {s.copy}
                    </p>
                  </div>
                </li>
              </Reveal>
            ))}
          </ol>
        </div>
      </div>
    </section>
  );
}
