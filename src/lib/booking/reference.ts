import "server-only";

import { randomInt } from "node:crypto";

/**
 * The booking reference.
 *
 * One reference per booking, minted server-side before anything is sent to a
 * payment provider, and used verbatim as three things: the hold's reference,
 * the provider's order id, and `bookings.reference`. The retired flow minted
 * two unrelated LL- values in two places, one in the browser and one on the
 * server, which meant a PayHere order id could never be matched back to the
 * booking it paid for.
 *
 * The old browser-side minter was `LL-${Date.now().toString(36).slice(-6)}`
 * with no random component at all, so two students paying inside the same
 * millisecond bucket produced the same id and the low digits wrapped roughly
 * every two years. This one is random.
 *
 * Server only because it uses node:crypto, and because a reference the browser
 * chose is a reference an attacker chose.
 */

/**
 * A Crockford-style alphabet with I, L, O, U, 0 and 1 removed.
 *
 * People read these out over the phone and copy them off a receipt: the pairs
 * that get confused doing that are exactly 0/O and 1/I/L, and U is dropped
 * because leaving it in lets the generator spell things nobody wants printed
 * on a child's invoice.
 */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";

/** 8 characters of a 30 character alphabet is about 6.5e11 references. */
const LENGTH = 8;

export const REFERENCE_PREFIX = "LL-";

/**
 * `LL-` plus 8 characters from the alphabet above.
 *
 * `randomInt` rather than `randomBytes` with a modulo: 256 is not a multiple
 * of 30, so folding a byte would make the first sixteen letters slightly more
 * likely than the rest. `randomInt` rejects and re-draws instead.
 *
 * Uniqueness is additionally enforced by `booking_holds.reference UNIQUE` and
 * `bookings.reference UNIQUE`. Callers retry once on a 23505 rather than
 * trusting the odds.
 */
export function bookingReference(): string {
  let body = "";
  for (let index = 0; index < LENGTH; index += 1) {
    body += ALPHABET.charAt(randomInt(ALPHABET.length));
  }
  return `${REFERENCE_PREFIX}${body}`;
}

/**
 * Shape check for a route param before it reaches the database.
 *
 * Deliberately looser than the minted shape, but only in the alphabet, not in
 * the case. This is a cheap guard against junk in a URL, not an assertion
 * about how a reference was produced: the retired flow minted 6 and 8
 * character base36 references that legitimately contain 0, 1, I, L, O and U,
 * and 404ing a real booking to be strict about an alphabet would be a worse
 * bug than the one it prevents.
 *
 * Uppercase-only is correct and is checked against the real retired code, not
 * inferred from the shape of a base36 call. BOTH legacy minters upper-cased
 * their output before returning it: the wizard's was
 * `LL-${Date.now().toString(36).toUpperCase().slice(-6)}` and the route's
 * built its two halves with `.toUpperCase()` as well. No lower case reference
 * has ever been stored, so accepting one would only widen what a crafted URL
 * can push at the database.
 */
const REFERENCE_PATTERN = /^LL-[0-9A-Z]{6,12}$/;

export function isBookingReference(value: string): boolean {
  if (typeof value !== "string") return false;
  return REFERENCE_PATTERN.test(value);
}
