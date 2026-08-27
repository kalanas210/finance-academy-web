import "server-only";

import Stripe from "stripe";

import type { Currency } from "@/lib/regions";

/**
 * The Stripe client, and the guards that let the app run without one.
 *
 * Every integration in this project degrades rather than crashes when its keys
 * are absent: `payhereConfigured()` in `src/lib/payhere.ts` and `dbConfigured()`
 * in `src/lib/db/index.ts` are the pattern, and this file follows it exactly.
 * With no `STRIPE_SECRET_KEY` the site boots, teachers publish gigs, students
 * browse, and checkout reports a clearly labelled simulated mode instead of
 * throwing at import time.
 *
 * That last point is why the client is built lazily. Constructing a `Stripe`
 * at module scope would run on every import of this file, including from the
 * checkout page of a clone that has no keys at all, and would throw before any
 * request handler had a chance to answer politely.
 *
 * Nothing here reaches the browser. `stripePublishableKey()` returns a value
 * that is safe to publish, but it travels inside `CheckoutIntentResponse`, and
 * is read on the server; a client component never imports this module.
 */

/**
 * The API version pinned by stripe@22.6.0.
 *
 * `StripeConfig.apiVersion` is typed as `LatestApiVersion`, a single string
 * literal, so this line stops compiling the moment the SDK is upgraded. That is
 * intended: a payment integration should fail loudly at build time rather than
 * quietly change behaviour, and the fix is to read the changelog and edit this
 * one constant, never to reach for a ts-ignore.
 */
const API_VERSION = "2026-08-26.dahlia";

/* The dev server re-evaluates modules on every hot reload. Without a global
   handle each edit would build a fresh client, exactly as the database pool
   does, so the same trick is used here. */
const globalForStripe = globalThis as unknown as { __lemonStripe?: Stripe };

/** True when STRIPE_SECRET_KEY is set. The degrade-gracefully guard. */
export function stripeConfigured() {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

/**
 * True when STRIPE_WEBHOOK_SECRET is set.
 *
 * Checked separately from the secret key on purpose. A deployment with a key
 * and no webhook secret can charge a student's card and then have no way to
 * verify the message that says so, which means it can take money it can never
 * turn into a booking. The status endpoint reports the two independently so
 * that half-configured state is visible before it costs anyone a lesson.
 */
export function stripeWebhookConfigured() {
  return Boolean(process.env.STRIPE_WEBHOOK_SECRET);
}

/**
 * The publishable key, or null.
 *
 * Publishable by design, but still handed out only through the checkout intent
 * response, so the one place that decides whether card payments are available
 * is the server.
 */
export function stripePublishableKey(): string | null {
  return process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || null;
}

/** Which set of keys is in use. Reported by /api/status, never used to gate. */
export function stripeMode(): "test" | "live" {
  return process.env.STRIPE_SECRET_KEY?.startsWith("sk_live_") ? "live" : "test";
}

/**
 * The client, or null when unconfigured.
 *
 * `maxNetworkRetries: 2` because a checkout that fails on one dropped
 * connection to Stripe is a lost booking, and the SDK attaches idempotency
 * keys to its own retries so a retried create cannot double charge.
 */
export function getStripe(): Stripe | null {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return null;

  if (!globalForStripe.__lemonStripe) {
    globalForStripe.__lemonStripe = new Stripe(key, {
      apiVersion: API_VERSION,
      typescript: true,
      maxNetworkRetries: 2,
    });
  }
  return globalForStripe.__lemonStripe;
}

/** Throws when unconfigured. Use only after `stripeConfigured()` has said yes. */
export function requireStripe(): Stripe {
  const stripe = getStripe();
  if (!stripe) {
    throw new Error("STRIPE_SECRET_KEY is not set. Set it in .env.local to take card payments.");
  }
  return stripe;
}

/**
 * Verifies a webhook and returns the event, or null.
 *
 * `rawBody` must be the string from `await request.text()`, read exactly once
 * and before anything else touches the body. Stripe signs the bytes it sent,
 * so parsing the JSON and re-serialising it produces a payload that can never
 * verify: key order, whitespace and number formatting all move. There is no
 * `bodyParser` switch to turn off in the App Router; reading the text IS the
 * raw body.
 *
 * Null means the caller should answer 400 and NOT retry, because a bad
 * signature is either a misconfigured secret or a forgery and neither is fixed
 * by sending the same message again. Anything that goes wrong after this point
 * is a real error and is allowed to throw.
 */
export async function verifyStripeEvent(
  rawBody: string,
  signature: string | null,
): Promise<Stripe.Event | null> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret || !signature) return null;

  const stripe = getStripe();
  if (!stripe) return null;

  try {
    /* The async form uses the platform's SubtleCrypto rather than a synchronous
       node:crypto call, which is what stripe-node recommends inside a request
       handler: the signature comparison is still constant time, and the event
       loop is not blocked while a webhook burst is verified. */
    return await stripe.webhooks.constructEventAsync(rawBody, signature, secret);
  } catch (error) {
    console.warn(
      "[stripe] webhook signature rejected:",
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

/**
 * Stripe wants a lowercase ISO code; our currency enum is uppercase.
 *
 * No conversion and no zero-decimal table. None of LKR, NZD, AUD or USD is a
 * Stripe zero-decimal currency, so all four are charged in minor units by
 * multiplying by 100, which is what `toMinor` already did. `formatCurrency`
 * rendering rupees without cents is a display choice and must never be read as
 * "LKR is zero-decimal".
 */
export function stripeCurrency(currency: Currency): string {
  return currency.toLowerCase();
}
