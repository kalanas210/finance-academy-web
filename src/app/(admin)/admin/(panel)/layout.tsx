import type { ReactNode } from "react";
import { AdminShell } from "@/components/admin/admin-shell";
import { requireAdmin } from "@/lib/admin-session";

/**
 * The gate, and the chrome behind it.
 *
 * Every real admin page sits under this layout; /admin/login deliberately does
 * not, which is what the sibling (auth) route group is for. Route groups do not
 * appear in the URL, so /admin/teachers is still /admin/teachers - the grouping
 * exists only to say which pages are behind the gate and which one is the door.
 *
 * proxy.ts bounces a visitor with no admin cookie before this renders, but a
 * cookie is not a session, a session is not an active account, and an admin
 * cookie is not a public one. The real check runs here and again on every page
 * underneath. Two checks is not waste: a page rendered on its own, or a layout
 * that stops being reached, must still refuse.
 *
 * `requireAdmin` here is src/lib/admin-session.ts, not the deleted helper of the
 * same name that used to live in src/lib/session.ts and read a boolean off a
 * public session. If an import of this name ever points back at the public
 * module again, the panel has quietly reopened to any account with a flag set.
 */

export default async function AdminPanelLayout({ children }: { children: ReactNode }) {
  const admin = await requireAdmin("/admin");

  return (
    <AdminShell admin={{ name: admin.name, email: admin.email }}>{children}</AdminShell>
  );
}
