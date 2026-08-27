import "server-only";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth, authConfigured, type AuthSession, type AuthUser } from "@/lib/auth";

/**
 * Reading the signed-in user, server side.
 *
 * proxy.ts only checks that a session cookie is present, which is cheap and
 * says nothing about whether the session is real. This module is the actual
 * check, and it is what every server component and action must use before
 * showing anything that belongs to an account.
 */

/**
 * Sanitises a `?next=` destination.
 *
 * A leading-slash test alone is not enough: `//evil.com` and `/\evil.com` are
 * both read by browsers as protocol-relative URLs, so either one would send a
 * student straight off the site immediately after they typed their password.
 * Only a single-slash-rooted relative path is allowed through.
 */
export function safeNext(value: string | null | undefined, fallback = "/account") {
  if (!value) return fallback;
  if (!value.startsWith("/")) return fallback;
  if (value.startsWith("//") || value.startsWith("/\\")) return fallback;
  return value;
}

/** The session, or null when signed out or when Postgres is not configured. */
export async function getSession(): Promise<AuthSession | null> {
  if (!authConfigured()) return null;

  /* headers() is read OUTSIDE the try on purpose. During static generation it
     throws a control-flow error to bail the route out to dynamic rendering,
     the same way redirect() does, and catching that would swallow the signal
     and log a scary line for what is normal behaviour. Only the database call
     below is worth guarding. */
  const requestHeaders = await headers();

  try {
    return await auth.api.getSession({ headers: requestHeaders });
  } catch (error) {
    /* A database that is configured but unreachable should read as signed out
       rather than crash the page that asked. */
    console.error("[auth] session lookup failed:", error);
    return null;
  }
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  return (await getSession())?.user ?? null;
}

/** For pages that make no sense signed out. Redirects rather than throwing. */
export async function requireUser(returnTo?: string): Promise<AuthUser> {
  const user = await getCurrentUser();
  if (!user) {
    redirect(returnTo ? `/login?next=${encodeURIComponent(returnTo)}` : "/login");
  }
  return user;
}

export async function requireAdmin(returnTo?: string): Promise<AuthUser> {
  const user = await requireUser(returnTo);
  if (!user.isAdmin) redirect("/account");
  return user;
}

/**
 * The consent gate.
 *
 * A 13-15 account whose parent has not approved yet can read the site, but
 * booking, chat and lessons stay closed. Sessions S4 and S6 call this before
 * checkout and before opening a conversation.
 */
export function isRestricted(user: Pick<AuthUser, "status">) {
  return user.status === "restricted";
}

export function isSuspended(user: Pick<AuthUser, "status">) {
  return user.status === "suspended";
}

/**
 * Whether this account may book, chat or join a lesson.
 *
 * Approved consent is required positively rather than restriction being
 * required absently. The difference matters: an account that somehow reached
 * the database without going through signupAction has no consent row and a
 * null consentStatus, and reads as `active` purely because that is the column
 * default. Asking for a yes rather than the absence of a no means such a row
 * is closed out instead of waved through.
 */
export function canBook(user: Pick<AuthUser, "status" | "consentStatus">) {
  if (isRestricted(user) || isSuspended(user)) return false;
  return user.consentStatus === "approved";
}
