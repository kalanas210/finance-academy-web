import { SectionHeading } from "@/components/ui/section-heading";
import { Reveal } from "@/components/ui/reveal";
import { regionContent } from "@/lib/region-content";
import type { RegionId } from "@/lib/regions";

/**
 * The qualifications named back to the visitor.
 *
 * This is the block that makes a regional page worth having. A parent in
 * Colombo is looking for O/L and A/L, one in Wellington for NCEA, and neither
 * should have to read past the other's to find their own.
 */
export function RegionCurriculum({ region }: { region: RegionId }) {
  const { curriculum } = regionContent(region);

  return (
    <section className="border-y border-line bg-canvas-2 py-20 lg:py-24">
      <div className="container-site">
        <SectionHeading
          eyebrow={curriculum.eyebrow}
          title={curriculum.title}
          copy={curriculum.copy}
        />

        <div className="mt-12 grid gap-5 md:grid-cols-3">
          {curriculum.columns.map((column, i) => (
            <Reveal key={column.heading} delay={i * 0.07}>
              <div className="h-full rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] sm:p-7">
                <h3 className="text-[1.05rem]">{column.heading}</h3>
                <ul className="mt-5 space-y-3 border-t border-line pt-5">
                  {column.items.map((item) => (
                    <li key={item} className="flex items-start gap-3 text-[0.9rem] text-ink-700">
                      <span
                        aria-hidden
                        className="mt-[7px] size-2 shrink-0 rotate-45 bg-accent-400"
                      />
                      {item}
                    </li>
                  ))}
                </ul>
              </div>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}
