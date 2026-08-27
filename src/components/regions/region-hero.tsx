import Image from "next/image";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { heroSlides } from "@/lib/content";
import { RegionFlag } from "@/components/regions/region-flag";
import { REGIONS, type RegionId } from "@/lib/regions";
import { regionContent } from "@/lib/region-content";

/**
 * The hero on a regional landing page.
 *
 * A quieter, still version of the home hero. The home page's slideshow tells
 * a four-stage story and is a client component; here the visitor arrived on a
 * page about one place, so the headline names that place and holds still. It
 * borrows the school photograph and the paper wash so the two pages feel like
 * the same site rather than cousins.
 */
export function RegionHero({ region }: { region: RegionId }) {
  const content = regionContent(region);
  const meta = REGIONS[region];
  const image = heroSlides[0].image;

  return (
    <section className="page-hero relative isolate flex min-h-[min(620px,88svh)] flex-col overflow-hidden bg-canvas pt-[72px] lg:min-h-[min(660px,90svh)] lg:pt-[80px]">
      <div className="absolute inset-x-0 bottom-0 top-[72px] -z-10 lg:top-[80px]">
        <Image
          src={image}
          alt=""
          fill
          priority
          sizes="100vw"
          className="object-cover object-[68%_top] lg:object-[center_top]"
        />
        {/* Same paper wash as the home hero: enough seat for the copy, gone
            before the faces. */}
        <div className="absolute inset-0 hidden bg-[linear-gradient(90deg,rgba(251,250,242,.93)_0%,rgba(251,250,242,.78)_32%,rgba(251,250,242,.3)_56%,rgba(251,250,242,0)_76%)] lg:block" />
        <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(251,250,242,.92)_0%,rgba(251,250,242,.76)_48%,rgba(251,250,242,.38)_100%)] lg:hidden" />
        <div className="absolute inset-x-0 bottom-0 h-40 bg-[linear-gradient(0deg,rgba(251,250,242,.9),rgba(251,250,242,.45)_55%,transparent)]" />
      </div>

      <div className="container-site flex flex-1 flex-col justify-center py-14 lg:py-16">
        <div className="max-w-[46rem]">
          <p className="inline-flex max-w-full flex-wrap items-center gap-x-3 gap-y-1 rounded-[6px] border border-ink-900/10 bg-white/75 py-2 pl-3 pr-4 shadow-[var(--shadow-card)] backdrop-blur-sm">
            <RegionFlag id={region} className="h-4 w-6" />
            <span className="text-[0.85rem] font-semibold text-pine-800">{content.eyebrow}</span>
            <span aria-hidden className="hidden h-3.5 w-px bg-ink-900/15 sm:block" />
            <span className="text-[0.85rem] font-medium text-ink-500">
              Prices in {meta.currency}
            </span>
          </p>

          <h1 className="mt-6 text-[clamp(1.9rem,7.5vw,2.2rem)] sm:text-[clamp(2.2rem,4.6vw,3.5rem)]">
            {content.title} <span className="mark-lemon">{content.accent}</span>
          </h1>

          <p className="mt-6 max-w-[35rem] text-[1.0625rem] leading-relaxed text-ink-700 sm:text-[1.15rem]">
            {content.copy}
          </p>

          <div className="mt-9 flex flex-wrap gap-3">
            <ButtonLink href="/teachers" size="lg">
              Book Your First Session <Arrow />
            </ButtonLink>
            <ButtonLink href="/courses" variant="outline" size="lg">
              Explore Courses <Arrow />
            </ButtonLink>
          </div>
        </div>
      </div>
    </section>
  );
}
