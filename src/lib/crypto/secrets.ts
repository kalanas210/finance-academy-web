import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

/**
 * At-rest encryption for secrets this app has to keep in Postgres, starting
 * with the Google Calendar connection's OAuth tokens (S12).
 *
 * Nothing else in this codebase encrypts anything before writing it to the
 * database: `storage.ts` restricts URL access to uploaded files, it does not
 * encrypt their bytes, and every provider secret up to this point (Stripe,
 * PayPal, PayHere, Whereby) is a static, rotatable API key that lives only in
 * an env var, never in a row. A user-consented OAuth refresh token is
 * different: it is the one durable secret this integration has, it has to
 * survive a process restart to be worth anything, and a Postgres dump or a
 * stray admin query should not be able to read it back in plain text.
 *
 * Same degrade-gracefully rule as every other integration
 * (`payhereConfigured()` in `src/lib/payhere.ts`, `dbConfigured()` in
 * `src/lib/db/index.ts`): with no `GOOGLE_TOKEN_ENCRYPTION_KEY` set,
 * `secretsConfigured()` reports false and `googleCalendarConfigured()`
 * (`src/lib/calendar/google.ts`) treats the whole Calendar integration as off
 * rather than ever writing a token in plain text. Generate one with:
 *
 *   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
 */

const ALGORITHM = "aes-256-gcm";
/** The standard, recommended nonce size for GCM. */
const IV_LENGTH = 12;

/** `null` when unset or not a 64-hex-character (32 byte) key. */
function keyBuffer(): Buffer | null {
  const raw = process.env.GOOGLE_TOKEN_ENCRYPTION_KEY;
  if (!raw || !/^[0-9a-f]{64}$/i.test(raw)) return null;
  return Buffer.from(raw, "hex");
}

export function secretsConfigured(): boolean {
  return keyBuffer() !== null;
}

/**
 * Encrypts one string. Returns `iv.authTag.ciphertext`, each segment base64,
 * so the packed value is a single column-friendly string with everything
 * `decryptSecret` needs to reverse it. Returns `null` rather than throwing
 * when the key is missing, matching every other "not configured" answer in
 * this codebase - a caller that forgot to check `secretsConfigured()` first
 * gets a value it cannot store, not a crashed request.
 */
export function encryptSecret(plaintext: string): string | null {
  const key = keyBuffer();
  if (!key) return null;

  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return [iv, authTag, encrypted].map((buf) => buf.toString("base64")).join(".");
}

/**
 * Reverses `encryptSecret`. Returns `null` on a missing key, a malformed
 * packed value, or a failed GCM auth-tag check (wrong key, or a value
 * tampered with or truncated) rather than throwing - every caller already has
 * to treat "no usable secret" as a normal, expected outcome (the equivalent
 * of `getGoogleAccessToken()` returning `null`), never a 500.
 */
export function decryptSecret(packed: string): string | null {
  const key = keyBuffer();
  if (!key) return null;

  const parts = packed.split(".");
  if (parts.length !== 3) return null;

  try {
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, "base64");
    const authTag = Buffer.from(tagB64, "base64");
    const data = Buffer.from(dataB64, "base64");

    const decipher = createDecipheriv(ALGORITHM, key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString("utf8");
  } catch (error) {
    console.error("[secrets] a stored secret could not be decrypted:", error);
    return null;
  }
}
