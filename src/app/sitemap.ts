import type { MetadataRoute } from "next";
import { REGION_IDS } from "@/lib/regions";
import { site } from "@/lib/site";

const routes = [
  "",
  "/about",
  "/courses",
  "/testimonials",
  "/resources",
  "/contact",
  "/book",
  "/teach",
  "/teachers",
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
        : route === "/book"
          ? 0.9
          : regionRoutes.includes(route)
            ? 0.9
            : 0.7,
  }));
}
