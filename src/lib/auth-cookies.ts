/**
 * The cookie names of the two Better Auth instances, in one place.
 *
 * S13 gave the admin panel its own Better Auth instance. Two instances on one
 * host is only safe if their session cookies have different names: Better Auth
 * writes `<prefix>.session_token` at path "/" and, without a distinct prefix,
 * both would write the SAME cookie and the last sign-in would silently end the
 * other session. Signing in to the admin panel would sign you out of the public
 * site, and a public token handed to the admin instance would look like a
 * corrupt session rather than someone else's.
 *
 * Note the default: better-auth's own JSDoc says `cookiePrefix` defaults to
 * `appName`, and that is wrong. The code is `options.advanced?.cookiePrefix ||
 * "better-auth"` (node_modules/better-auth/dist/cookies/index.mjs), so the
 * public instance's `appName: "Lemon Learning"` has never affected its cookie
 * name and the prefix below is what it has always used. Changing PUBLIC_COOKIE_
 * PREFIX would sign out every student and teacher at once.
 *
 * This module is deliberately plain: no "server-only", no database, no
 * better-auth import. `src/proxy.ts` reads it on every matched request and must
 * not pull an auth instance or a Postgres pool in behind it.
 */

export const PUBLIC_COOKIE_PREFIX = "better-auth";

export const ADMIN_COOKIE_PREFIX = "lemon-admin";

/**
 * Both spellings of one session cookie.
 *
 * Better Auth prefixes the name with `__Secure-` as soon as cookies are secure,
 * which is anywhere on https, so dev and production do not agree on it and both
 * have to be checked.
 */
export function sessionCookieNames(prefix: string) {
  const name = `${prefix}.session_token`;
  return [`__Secure-${name}`, name] as const;
}
