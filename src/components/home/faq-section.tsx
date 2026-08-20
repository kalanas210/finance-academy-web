import { MessageCircleQuestion } from "lucide-react";
import { faqs } from "@/lib/content";
import { Accordion } from "@/components/ui/accordion";
import { Reveal } from "@/components/ui/reveal";
import { Arrow, ButtonLink } from "@/components/ui/button";

export function FaqSection() {
  return (
    <section className="bg-canvas-2 py-20 lg:py-28">
      <div className="container-site">
        <div className="grid gap-12 lg:grid-cols-[.8fr_1.2fr] lg:gap-20">
          <div className="lg:sticky lg:top-28 lg:self-start">
            <Reveal>
              <span className="grid size-12 place-items-center rounded-xl bg-navy-800 text-accent-300">
                <MessageCircleQuestion className="size-5" />
              </span>
              <h2 className="mt-6 text-[clamp(1.85rem,3.6vw,2.9rem)] leading-[1.12]">
                Frequently asked <span className="text-brand-600">questions</span>
              </h2>
              <p className="mt-5 text-[1.0625rem] leading-relaxed text-ink-500">
                Still unsure about something? A discovery session is free, ask everything there.
              </p>
              <div className="mt-8">
                <ButtonLink href="/contact" variant="outline" size="lg">
                  Ask a question <Arrow />
                </ButtonLink>
              </div>
            </Reveal>
          </div>

          <Reveal delay={0.08}>
            <div className="rounded-2xl border border-line bg-white px-6 shadow-[var(--shadow-card)] sm:px-8">
              <Accordion items={faqs} />
            </div>
          </Reveal>
        </div>
      </div>
    </section>
  );
}
