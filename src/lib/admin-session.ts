import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  adminAuth,
  adminAuthConfigured,
  type AdminAuthSession,
  type AdminAuthUser,
} from "@/lib/admin-auth";

/**
 * Reading the signed-in administrator, server side.
 *
 * The mirror of src/lib/session.ts, and deliberately not an extension of it.
 * Nothing here touches the public `user` table or the public session cookie, so
 * there is no path by which a student session, however it was obtained, resolves
 * to an administrator. `requireAdmin` used to live in src/lib/session.ts as
 * `requireUser()` plus a boolean; it does not any more, and it must not come
 * back - that boolean was the door S13 closed.
 *
 * proxy.ts bounces a visitor with no admin cookie before the page renders, but a
 * cookie is not a session and a live session is not an active account, so the
 * real check runs here, on every page.
 */

export const ADMIN_HOME = "/admin";
export const ADMIN_LOGIN = "/admin/login";

/**
 * Sanitises a `?next=` destination for the panel.
 *
 * Stricter than the public `safeNext`, which only has to keep a visitor on the
 * site. This one also has to keep them inside the panel: an open redirect out of
 * an admin sign-in is a phishing lure aimed at the account that can read every
 * safeguarding report. `//evil.com` and `/\evil.com` are read by browsers as
 * protocol-relative URLs, so a leading-slash test alone would let both through.
 */
export function safeAdminNext(value: string | null | undefined, fallback = ADMIN_HOME) {
  if (!value) return fallback;
  if (!value.startsWith("/admin")) return fallback;
  if (value.startsWith("//") || value.startsWith("/\\")) return fallback;
  /* Sending someone back to the sign-in page they just left is a loop. */
  if (value === ADMIN_LOGIN || value.startsWith(`${ADMIN_LOGIN}?`)) return fallback;
  return value;
}

/** The admin session, or null when signed out or Postgres is not configured. */
export async function getAdminSession(): Promise<AdminAuthSession | null> {
  if (!adminAuthConfigured()) return null;

  /* Read OUTSIDE the try, for the reason src/lib/session.ts gives: during static
     generation headers() throws a control-flow error to bail the route out to
     dynamic rendering, and catching it would swallow the signal. */
  const requestHeaders = await headers();

  try {
    return await adminAuth.api.getSession({ headers: requestHeaders });
  } catch (error) {
    console.error("[admin-auth] session lookup failed:", error);
    return null;
  }
}

/**
 * The signed-in administrator, or null.
 *
 * A disabled account reads as signed out even while its session row is still
 * live. Disabling revokes the sessions too (see src/lib/admin-staff-actions.ts),
 * so this is the belt to that braces: a session issued a moment before the
 * account was turned off must not survive on the strength of its own expiry.
 */
export async function getCurrentAdmin(): Promise<AdminAuthUser | null> {
  const admin = (await getAdminSession())?.user ?? null;
  if (!admin) return null;
  if (admin.status !== "active") return null;
  return admin;
}

/**
 * For everything behind the panel. Redirects rather than throwing.
 *
 * `returnTo` becomes the `?next=` on the sign-in page, so an admin who followed
 * a deep link lands back on it instead of the dashboard.
 */
export async function requireAdmin(returnTo?: string): Promise<AdminAuthUser> {
  const admin = await getCurrentAdmin();
  if (!admin) {
    redirect(returnTo ? `${ADMIN_LOGIN}?next=${encodeURIComponent(returnTo)}` : ADMIN_LOGIN);
  }
  return admin;
}

export type { AdminAuthUser };
