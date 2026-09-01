import { whyChoose } from "@/lib/content";
import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";

export function WhyChoose() {
  return (
    <section className="py-24 lg:py-32 bg-canvas">
      <div className="container-site max-w-[1400px]">
        <SectionHeading
          align="left"
          eyebrow="Why students choose us"
          title={
            <>
              Six reasons students stay <br className="hidden md:block"/> for the <span className="text-pine-700">whole term</span>
            </>
          }
          copy="Coaching that adapts to the student, not a fixed curriculum everyone has to fit into."
        />

        <div className="mt-16 grid sm:grid-cols-2 lg:grid-cols-3 border-t border-l border-line-strong/40">
          {whyChoose.map((item, i) => (
            <Reveal 
              key={item.title} 
              delay={i * 0.08} 
              className="border-b border-r border-line-strong/40 p-8 lg:p-12 transition-colors duration-500 hover:bg-white/60"
            >
              <span className="block text-6xl md:text-7xl font-light text-pine-900/30 mb-8 font-sans tracking-tight">
                {String(i + 1).padStart(2, "0")}
              </span>
              <h3 className="text-[1.1rem] font-bold text-pine-950 uppercase tracking-widest mb-4">
                {item.title}
              </h3>
              <p className="text-[1.05rem] leading-relaxed text-ink-600">
                {item.copy}
              </p>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
