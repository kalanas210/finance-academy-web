import { createHash, timingSafeEqual } from "node:crypto";

/**
 * The bearer check on the two scheduled-job routes.
 *
 * The jobs normally run in process, started from `src/instrumentation.ts`, and
 * these routes exist for the day that stops being true: a VPS running several
 * containers, or PM2 in cluster mode, has several Node processes and therefore
 * several schedulers, and the honest fix is to turn the in-process one off with
 * DISABLE_CRON and drive the routes from one system cron instead.
 *
 * Deliberately not a `"use server"` module and deliberately not exported from
 * one. Everything in here is read-only, but the habit matters: a helper that
 * decides whether a caller may run a privileged job has no business also being
 * a network-callable endpoint.
 */

/**
 * True only when CRON_SECRET is set and the request carries it as a bearer
 * token.
 *
 * An unset CRON_SECRET fails closed. The alternative, treating "no secret
 * configured" as "no authentication required", would leave a public endpoint on
 * every fresh clone that sends real reminder emails and deletes real
 * recordings, and it would do it silently, because nothing about a working
 * in-process scheduler tells you the routes are also wide open.
 */
export function cronAuthorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const header = request.headers.get("authorization");
  if (!header) return false;

  /* The scheme is case-insensitive per RFC 7235, and a hand-written crontab
     entry is exactly the place a capital B or a stray second space shows up. */
  const match = /^bearer\s+(.+)$/i.exec(header.trim());
  const token = match?.[1]?.trim();
  if (!token) return false;

  return sameSecret(token, secret);
}

/**
 * Constant-time comparison of two secrets of unknown length.
 *
 * `timingSafeEqual` throws when the buffers differ in length, so comparing the
 * raw strings would need a length check first, and that check leaks the length
 * of CRON_SECRET to anyone willing to time the responses. Hashing both sides
 * first makes every comparison exactly 32 bytes: the lengths can no longer
 * differ, the early return disappears, and a wrong guess costs an attacker the
 * same time whatever they sent.
 */
function sameSecret(given: string, expected: string): boolean {
  const a = createHash("sha256").update(given, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}
