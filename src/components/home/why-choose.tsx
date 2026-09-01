import { whyChoose } from "@/lib/content";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";

export function WhyChoose() {
  return (
    <section className="py-20 lg:py-28">
      <div className="container-site">
        <SectionHeading
          align="center"
          eyebrow="Why students choose us"
          title={
            <>
              Six reasons students stay for the{" "}
              <span className="text-brand-600">whole term</span>
            </>
          }
          copy="Coaching that adapts to the student, not a fixed curriculum everyone has to fit into."
        />

        <div className="mt-16 grid sm:grid-cols-2 lg:grid-cols-3 border-t border-l border-line">
          {whyChoose.map((item, i) => (
            <Reveal 
              key={item.title} 
              delay={i * 0.08} 
              className="group border-b border-r border-line bg-white/0 p-8 lg:p-12 transition-colors duration-500 hover:bg-white"
            >
              <span className="block text-6xl md:text-7xl font-light text-pine-900/15 mb-8 font-sans tracking-tighter transition-colors duration-500 group-hover:text-brand-600/30">
                {String(i + 1).padStart(2, "0")}
              </span>
              <h3 className="text-[1.2rem] font-semibold text-pine-950 mb-3">
                {item.title}
              </h3>
              <p className="text-[1.05rem] leading-relaxed text-ink-500">
                {item.copy}
              </p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
