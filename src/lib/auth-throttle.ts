import "server-only";

/**
 * A small throttle in front of the credential endpoints.
 *
 * Better Auth has its own rate limiter, but it only sees requests that arrive
 * over HTTP through a route handler. Sign-in here is a Server Action calling
 * `auth.api.*` in process, so it walks straight past that limiter, which would
 * leave unlimited password guessing against accounts belonging to children -
 * and, since S13, against the administrator accounts that can read every one of
 * their conversations.
 *
 * It is per process and in memory, which is honest for the deployment model:
 * one Node process on one VPS. If the app is ever run across several processes
 * this has to move into Postgres, and there is a rate-limit table available in
 * Better Auth for exactly that.
 *
 * This lived inside src/lib/auth-actions.ts until S13 needed the same counters
 * for the admin sign-in. It could not simply be exported from there: every
 * export of a `"use server"` module becomes a network-callable endpoint, so
 * exporting `clearThrottle` would have published a way for anyone to wipe the
 * budget they had just spent. Hence a plain module, deliberately NOT
 * `"use server"`, that both action files import.
 */

const ATTEMPTS = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 15 * 60 * 1000;

/**
 * Per bucket, in one 15 minute window.
 *
 * The account limit is the tight one, because that is the bucket an attacker
 * has to get through to reach a particular student's password. The address
 * limit is deliberately loose: our students sit in school computer rooms and
 * share one public address between a whole class, so a tight per-address cap
 * would lock out a lab full of children to slow down an attacker who can change
 * address anyway.
 *
 * `admin` is tighter than all of them and makes the opposite trade. There are
 * three or four administrators, they know their own password, and none of them
 * is sitting in a school computer room. Locking the panel for fifteen minutes
 * after five wrong guesses costs a real admin almost nothing and costs an
 * attacker the attack.
 */
export const LIMITS = { account: 10, address: 60, signup: 20, admin: 5 } as const;

export function throttled(key: string, max: number) {
  const now = Date.now();
  const entry = ATTEMPTS.get(key);

  if (!entry || entry.resetAt < now) {
    ATTEMPTS.set(key, { count: 1, resetAt: now + WINDOW_MS });
    /* Opportunistic sweep, so the map cannot grow without bound. */
    if (ATTEMPTS.size > 5000) {
      for (const [k, v] of ATTEMPTS) if (v.resetAt < now) ATTEMPTS.delete(k);
    }
    return false;
  }

  entry.count += 1;
  return entry.count > max;
}

/** Signing in successfully clears the account's budget. */
export function clearThrottle(key: string) {
  ATTEMPTS.delete(key);
}

/**
 * A best-effort caller identity for throttling.
 *
 * These headers are set by whatever sits in front of the app, and a direct
 * caller can spoof them, so this buckets honest traffic rather than stopping a
 * determined attacker. On the VPS, Cloudflare sets cf-connecting-ip and it is
 * the value worth trusting; everything else is a fallback.
 */
export function clientKey(requestHeaders: Headers) {
  return (
    requestHeaders.get("cf-connecting-ip") ??
    requestHeaders.get("x-real-ip") ??
    requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}
