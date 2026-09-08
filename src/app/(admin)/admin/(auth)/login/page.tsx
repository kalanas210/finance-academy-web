import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AdminLoginForm } from "@/components/admin/admin-login-form";
import { adminAuthConfigured } from "@/lib/admin-auth";
import { getCurrentAdmin, safeAdminNext } from "@/lib/admin-session";
import { FormNotice } from "@/components/auth/auth-card";

/**
 * The panel's door.
 *
 * The one page under (admin) that a signed-out visitor is meant to reach, which
 * is why it sits in its own route group beside (panel) rather than under the
 * gate. proxy.ts lets it through by name for the same reason.
 *
 * It is not the public /login and never redirects to it. A password typed here
 * is checked against admin_accounts; a student's password will not open it, and
 * saying so plainly is better than a form that silently never works. Equally, an
 * administrator's password will not open the public form - the two instances
 * cannot read each other's tables.
 *
 * There is no "create an account" link, no password reset link and no social
 * button, because none of those exist for an administrator. A forgotten password
 * is reset from a terminal with `npm run admin -- password --email you@...`, by
 * someone who already has access to the server. That is the recovery path only:
 * an administrator who can still sign in changes their own password on
 * /admin/staff, and a colleague adds a new administrator from the same screen.
 * Neither belongs on this page - a reset link here would be a way in for anyone
 * who can read the mailbox, which is the whole thing the second instance exists
 * to avoid.
 */

export const metadata: Metadata = {
  title: "Sign in",
  robots: { index: false, follow: false },
};

export default async function AdminLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const destination = safeAdminNext(next);

  if (await getCurrentAdmin()) redirect(destination);

  return (
    <main
      id="admin-main"
      className="relative flex min-h-dvh items-center justify-center overflow-hidden bg-shell px-5 py-16"
    >
      <div className="bg-dots absolute inset-0 opacity-[0.07]" />
      <div className="absolute inset-x-0 top-0 h-[3px] bg-accent-400" />

      <div className="relative w-full max-w-[420px]">
        <div className="text-center">
          <h1 className="text-[clamp(1.5rem,4vw,1.875rem)] text-white">Lemon Learning admin</h1>
          <p className="mt-3 text-[0.9375rem] leading-relaxed text-white/65">
            This panel is separate from the main site. Sign in with your administrator account.
          </p>
        </div>

        <div className="mt-8 rounded-2xl border border-white/10 bg-white p-6 shadow-[0_20px_60px_-30px_rgba(0,0,0,.6)] sm:p-8">
          {adminAuthConfigured() ? null : (
            <FormNotice tone="info">
              The admin panel needs a database. Start Postgres with docker compose up -d and set
              DATABASE_URL in .env.local.
            </FormNotice>
          )}
          <AdminLoginForm next={destination === "/admin" ? undefined : destination} />
        </div>

        <p className="mt-6 text-center text-[0.85rem] leading-relaxed text-white/45">
          Student and teacher accounts sign in on the main site.
        </p>
      </div>
    </main>
  );
}
