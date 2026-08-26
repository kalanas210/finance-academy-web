import {
  BriefcaseBusiness,
  CalendarClock,
  Compass,
  Globe2,
  MonitorPlay,
  UserRoundCog,
  type LucideIcon,
} from "lucide-react";
import { whyChoose } from "@/lib/content";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";

const icons: Record<string, LucideIcon> = {
  "user-round-cog": UserRoundCog,
  "briefcase-business": BriefcaseBusiness,
  "calendar-clock": CalendarClock,
  "monitor-play": MonitorPlay,
  "globe-2": Globe2,
  compass: Compass,
};

export function WhyChoose() {
  return (
    <section className="py-20 lg:py-28">
      <div className="container-site">
        <SectionHeading
          align="center"
          eyebrow="Why students choose me"
          title={
            <>
              Six reasons students stay for the{" "}
              <span className="text-brand-600">whole term</span>
            </>
          }
          copy="Coaching that adapts to the student, not a fixed curriculum everyone has to fit into."
        />

        <div className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {whyChoose.map((item, i) => {
            const Icon = icons[item.icon] ?? Compass;
            return (
              <Reveal key={item.title} delay={i * 0.06}>
                <article className="group relative h-full overflow-hidden rounded-2xl border border-line bg-white p-7 transition-all duration-500 ease-[cubic-bezier(.16,1,.3,1)] hover:-translate-y-1.5 hover:border-brand-200 hover:shadow-[var(--shadow-lift)]">
                  <span className="pointer-events-none absolute -right-10 -top-10 size-28 rounded-full bg-brand-50 opacity-0 transition-opacity duration-500 group-hover:opacity-100" />
                  <span className="relative grid size-12 place-items-center rounded-xl bg-pine-800 text-accent-300 transition-transform duration-500 group-hover:scale-105">
                    <Icon className="size-5" />
                  </span>
                  <h3 className="relative mt-6 text-[1.2rem]">{item.title}</h3>
                  <p className="relative mt-3 text-[0.9375rem] leading-relaxed text-ink-500">
                    {item.copy}
                  </p>
                  <span className="absolute inset-x-7 bottom-0 h-px scale-x-0 bg-[linear-gradient(90deg,var(--color-brand-400),transparent)] transition-transform duration-500 group-hover:scale-x-100" />
                </article>
              </Reveal>
            );
          })}
        </div>
      </div>
    </section>
  );
}
