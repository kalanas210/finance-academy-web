import type { MetadataRoute } from "next";
import { REGION_IDS } from "@/lib/regions";
import { site } from "@/lib/site";

/* `/book` is gone: next.config.ts 308s it to /teachers, and a sitemap should
   only ever list the destination of a redirect, never the redirect itself.
   /teachers takes over as the page every conversion path now points at, so it
   carries the weight /book used to. /account is deliberately absent: it
   requires a signed-in student and has nothing for a crawler to index. It also
   named /checkout until S13; that route was deleted outright in S12, and a
   comment explaining the absence of something that does not exist reads as
   though it might. The same judgement is now enforced a layer earlier too -
   robots.ts disallows /account and /admin, so a crawler is asked not to fetch
   them at all rather than only not to list them here. */
const routes = [
  "",
  "/about",
  "/courses",
  "/testimonials",
  "/resources",
  "/contact",
  "/teach",
  "/teachers",
  /* /privacy is public and meant to be found. It carries the two disclosures
     the chat build makes about reading and screening messages, and a parent
     looking for them should not have to already know the url. */
  "/privacy",
];

/* The regional landings are real destinations, not redirects, so they belong
   in the sitemap. They rank just under the home page and above the rest. */
const regionRoutes = REGION_IDS.map((id) => `/${id}`);

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();

  return [...routes, ...regionRoutes].map((route) => ({
    url: `${site.url}${route}`,
    lastModified: now,
    changeFrequency: route === "" ? "weekly" : "monthly",
    priority:
      route === ""
        ? 1
        : route === "/teachers"
          ? 0.9
          : regionRoutes.includes(route)
            ? 0.9
            : 0.7,
  }));
}
