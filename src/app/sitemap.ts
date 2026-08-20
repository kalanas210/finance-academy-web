import type { MetadataRoute } from "next";
import { site } from "@/lib/site";

const routes = ["", "/about", "/courses", "/testimonials", "/resources", "/contact", "/book"];

export default function sitemap(): MetadataRoute.Sitemap {
  const now = new Date();
  return routes.map((route) => ({
    url: `${site.url}${route}`,
    lastModified: now,
    changeFrequency: route === "" ? "weekly" : "monthly",
    priority: route === "" ? 1 : route === "/book" ? 0.9 : 0.7,
  }));
}
