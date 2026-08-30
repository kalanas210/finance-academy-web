import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AdminNav } from "@/components/admin/admin-nav";
import { requireAdmin } from "@/lib/session";

/**
 * The admin shell.
 *
 * proxy.ts bounces a visitor with no session cookie, but a cookie is not a
 * session and a session is not an admin, so the real check runs here and
 * again on every page underneath. Two checks is not waste: a page rendered
 * on its own, or a layout that stops being reached, must still refuse.
 *
 * Nothing here reads cookies() or headers() directly. requireAdmin does, and
 * that is the one dynamic read this section wants; every /admin route is
 * dynamic anyway because all of it is about who is asking.
 */

export const metadata: Metadata = {
  title: { default: "Admin", template: "%s · Admin" },
  robots: { index: false, follow: false },
};

export default async function AdminLayout({ children }: { children: ReactNode }) {
  await requireAdmin("/admin");

  return (
    <>
      {/* page-hero is what the landscape-phone rule in globals.css keys off,
          so this strip keeps the padding that clears the fixed header. */}
      <section className="page-hero border-b border-line bg-canvas-2 pt-[96px] lg:pt-[116px]">
        <div className="container-site">
          <p className="eyebrow">Lemon Learning</p>
          <h1 className="mt-3 text-[clamp(1.75rem,3.4vw,2.5rem)]">Admin</h1>
          <p className="mt-4 max-w-2xl text-[0.9375rem] leading-relaxed text-ink-500">
            Teacher applications and the documents behind them, the lessons that have been
            booked, and the price limits every gig is checked against. Decisions made here are
            recorded against your account, and so is every recording anyone opens.
          </p>

          <div className="mt-8 border-t border-line">
            <AdminNav />
          </div>
        </div>
      </section>

      <div className="container-site py-10 lg:py-14">{children}</div>
    </>
  );
}
