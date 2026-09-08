import type { MetadataRoute } from "next";
import { site } from "@/lib/site";

/* The panel and the signed-in account area are closed to crawlers here as well
   as in their own page metadata, and the two are not the same instruction
   written twice - they fail in opposite directions, so each one covers the
   other's gap.

   `robots: { index: false }` on the admin layout is a directive not to INDEX,
   and a crawler can only obey it after it has already fetched the page and
   read the tag. Every unauthenticated request into the panel is a redirect to
   the login screen, and a redirect carries no HTML and therefore no meta tag
   at all, so that metadata speaks for exactly one publicly reachable URL (the
   login page itself) and says nothing about the panel routes behind it. A
   crawler that learns /admin/orders from anywhere else keeps asking for it.

   Disallow is the half that stops the request being made. On its own it would
   be the weaker of the two, because a disallowed URL can still be listed
   URL-only when another site links to it: the crawler never fetches the page,
   so it never sees the noindex it was told not to go and look at. Together,
   the Disallow keeps the panel out of crawl traffic entirely and the noindex
   keeps the one page that does render to a stranger out of the index. Drop
   either and one of those two holes reopens.

   These are prefix matches, so /admin also covers everything under it. Any
   future PUBLIC route whose path merely starts with these letters would be
   swallowed by that and would need its own Allow line; there is nothing like
   that today.

   /account is here for the reason sitemap.ts already gives for leaving it out
   of the sitemap: every page under it requires a signed-in student, so there
   is nothing behind it a crawler could read even where it is allowed to ask. */
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/admin", "/account"] },
    sitemap: `${site.url}/sitemap.xml`,
  };
}
