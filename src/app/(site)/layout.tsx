import type { Metadata, Viewport } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { SiteHeader } from "@/components/layout/site-header";
import { SiteFooter } from "@/components/layout/site-footer";
import { RegionProvider } from "@/components/regions/region-provider";
import { site } from "@/lib/site";
import "../globals.css";

/**
 * The public site's root layout.
 *
 * S13 made this one root layout of two. It used to be src/app/layout.tsx and
 * wrapped everything, including /admin, which is why the admin pages carried a
 * pt-[96px] offset to clear the fixed header rendered here. The panel now has
 * its own root layout in src/app/(admin), with no header, no footer and no
 * region provider, and this one no longer renders above it.
 *
 * Route groups are URL-transparent, so nothing about the public URLs changed:
 * (site)/about is still /about. What did change is that navigating between the
 * two groups is a full page load rather than a client transition, which is what
 * Next does across root layouts and is correct here - they are two different
 * applications wearing the same design system.
 */
export const metadata: Metadata = {
  metadataBase: new URL(site.url),
  title: {
    default: `${site.fullName}, Commerce, Accounting & Finance Coaching`,
    template: `%s · ${site.name}`,
  },
  description: site.description,
  keywords: [
    "NCEA Accounting tutor New Zealand",
    "Commerce tutor Auckland",
    "HSC VCE Accounting tutor Australia",
    "CIMA tutor New Zealand",
    "Finance coaching Sri Lanka",
    "Online accounting classes",
    "CIMA case study coaching",
  ],
  openGraph: {
    type: "website",
    title: `${site.fullName}, School to Professional Finance Coaching`,
    description: site.description,
    siteName: site.fullName,
  },
  robots: { index: true, follow: true },
};

/* viewportFit lets .container-site read env(safe-area-inset-*), so the gutters
   clear the notch when a phone is held sideways. Pinch zoom is left alone on
   purpose, disabling it locks readers out. */
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#fffdf6",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="antialiased">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-[6px] focus:bg-pine-900 focus:px-5 focus:py-3 focus:text-sm focus:font-semibold focus:text-white"
        >
          Skip to content
        </a>
        {/* The provider is a client component and reads nothing on the
            server, so the layout stays static and every page under it keeps
            its prerendering. Do NOT add cookies() or headers() here. */}
        <RegionProvider>
          <SiteHeader />
          <main id="main">{children}</main>
          <SiteFooter />
        </RegionProvider>
      </body>
    </html>
  );
}
