import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { RegionLanding } from "@/components/regions/region-landing";
import { regionContent } from "@/lib/region-content";
import { REGION_IDS, REGIONS, toRegion } from "@/lib/regions";
import { site } from "@/lib/site";

/**
 * The four crawlable regional landing pages: /nz /au /lk /global.
 *
 * These are prerendered at build time. The page reads no cookie and no
 * header, because the URL already says which region it is about, and reading
 * either would turn all four dynamic.
 *
 * Guarding unknown slugs matters more than it looks. A single dynamic segment
 * at the root catches EVERY one-segment URL that is not a real static route,
 * so without a guard `/consent`, `/foo` and every crawler typo would render a
 * landing page instead of a 404. Two things stop that, deliberately both:
 *
 *   dynamicParams = false   only the four generated params are served
 *   toRegion() + notFound() a second check inside the page
 *
 * The belt is not redundant. `dynamicParams` stops working the day anyone
 * enables Cache Components in next.config.ts, and it would fail silently.
 */

export const dynamicParams = false;

export function generateStaticParams(): { region: string }[] {
  return REGION_IDS.map((region) => ({ region }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ region: string }>;
}): Promise<Metadata> {
  const region = toRegion((await params).region);
  if (!region) return {};

  const content = regionContent(region);
  const path = `/${region}`;

  return {
    title: content.metaTitle,
    description: content.metaDescription,
    alternates: { canonical: path },
    openGraph: {
      type: "website",
      title: `${content.metaTitle} · ${site.name}`,
      description: content.metaDescription,
      siteName: site.fullName,
      url: path,
      locale: REGIONS[region].ogLocale,
    },
  };
}

export default async function RegionPage({ params }: { params: Promise<{ region: string }> }) {
  const region = toRegion((await params).region);
  if (!region) notFound();

  return <RegionLanding region={region} />;
}
