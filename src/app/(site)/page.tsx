import type { Metadata } from "next";
import { RegionLanding } from "@/components/regions/region-landing";
import { regionContent } from "@/lib/region-content";
import { getRegion } from "@/lib/region-server";

/**
 * `/` serves whichever variant suits the visitor, so its body can be
 * byte-identical to one of the four named routes. The explicit canonical
 * stops the two competing for the same search result, and the title and
 * description follow the variant actually served rather than describing a
 * region the reader is not in.
 */
export async function generateMetadata(): Promise<Metadata> {
  const content = regionContent(await getRegion());

  return {
    title: content.metaTitle,
    description: content.metaDescription,
    alternates: { canonical: "/" },
  };
}

/**
 * The home page, rendered as whichever region the visitor is in.
 *
 * It does NOT redirect to /nz or /lk. A visitor who typed the bare domain
 * stays on the bare domain and simply sees copy and prices that suit them,
 * which is also what keeps the four /nz /au /lk /global URLs meaningful as
 * separate, crawlable pages rather than redirect targets.
 *
 * Reading the cookie and the country header makes this one route dynamic.
 * That is the whole cost of the region system, and it is contained here
 * because getRegion() is never called from the root layout.
 */
export default async function HomePage() {
  const region = await getRegion();
  return <RegionLanding region={region} />;
}
