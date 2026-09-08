import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import "../globals.css";

/**
 * The admin panel's root layout, and the reason there are now two.
 *
 * This emits its own `<html>` and `<body>`. It is not nested inside the public
 * site's layout, so nothing the marketing site renders can appear here: no
 * SiteHeader, no SiteFooter, no RegionProvider. That is not tidiness. The public
 * header is a client component that fetches /api/auth/get-session on every
 * navigation and polls /api/chat/unread, both of which belong to the PUBLIC
 * Better Auth instance; rendering it in the panel would have an administrator's
 * screen asking the student session endpoint who they are, and painting a public
 * avatar over an admin page. The two identities must not meet in the browser any
 * more than they meet in the database.
 *
 * What it does keep from the public root layout, and why each one:
 *
 *  - globals.css, which is where every token and every base rule lives. The
 *    panel is the same product and wears the same warm paper and pine.
 *  - Both Geist font variables on <html>. They are what --font-sans resolves
 *    to; without them the whole panel silently falls back to system-ui.
 *  - viewportFit "cover", because the shell's gutters read env(safe-area-inset-*).
 *  - A skip link, same class string as the public one.
 *
 * And what it inverts: `robots` is noindex/nofollow here, where the public root
 * declares index/follow. src/app/robots.ts disallows /admin as well, so the
 * panel is refused twice - once to a crawler that reads robots.txt and once to
 * one that only reads the page.
 *
 * There is deliberately no auth check in this file. /admin/login lives under it
 * and has to be reachable signed out; the gate is one level down, in
 * admin/(panel)/layout.tsx, which is the layout every real page sits beneath.
 */

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s · Lemon Learning Admin" },
  description: "Lemon Learning administration.",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#0b1d13",
};

export default function AdminRootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`}>
      <body className="antialiased bg-canvas">
        <a
          href="#admin-main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[100] focus:rounded-[6px] focus:bg-pine-900 focus:px-5 focus:py-3 focus:text-sm focus:font-semibold focus:text-white"
        >
          Skip to content
        </a>
        {children}
      </body>
    </html>
  );
}
