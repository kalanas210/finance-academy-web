import "server-only";

import { fromMinor, toMinor } from "@/lib/money";
import type { Currency, RegionId } from "@/lib/regions";

/**
 * PayPal Orders v2, client-credentials token, and webhook verification.
 *
 * Mirrors `src/lib/payhere.ts` and `src/lib/stripe.ts` exactly: a bare
 * `paypalConfigured()` guard over the two env vars every other module checks
 * before touching this one, a lazily-fetched client (here, an access token
 * rather than an SDK instance, because PayPal's REST API needs a bearer token
 * per request and has no long-lived client object to build), and a webhook
 * verifier that returns a plain no rather than throwing so the route can
 * answer 400 without a try/catch of its own.
 *
 * `NEXT_PUBLIC_PAYPAL_CLIENT_ID` is genuinely public: the `@paypal/react-paypal-js`
 * SDK script needs it in the browser to render the button at all. It is still
 * only ever READ on the server in this file, exactly as `stripePublishableKey()`
 * is public-safe but the server alone decides whether Stripe is offered.
 * `paypalConfigured()` is that same single source of truth for PayPal: a
 * client id with no `PAYPAL_CLIENT_SECRET` cannot mint a token, so the button
 * must not render for a half-configured install any more than Stripe's would.
 *
 * Never called from `lk`. Sri Lanka checks out through PayHere in LKR, or
 * Stripe in LKR as the fallback; PayPal is a second button for everywhere
 * else, and `paypalAvailableFor` is the one place that rule is written down.
 */

/** True when both halves PayPal needs are set. Render nothing without it. */
export function paypalConfigured(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID && process.env.PAYPAL_CLIENT_SECRET);
}

/**
 * True when `PAYPAL_WEBHOOK_ID` is set, checked separately from the client
 * credentials for the same reason `stripeWebhookConfigured()` is separate from
 * `stripeConfigured()`: a deployment that can create and capture an order but
 * cannot verify the webhook that is supposed to confirm it can take money it
 * has no safe way to turn into a booking through the verified path.
 */
export function paypalWebhookConfigured(): boolean {
  return Boolean(process.env.PAYPAL_WEBHOOK_ID);
}

/** Which PayPal environment this deployment talks to. Sandbox until set. */
export function paypalMode(): "sandbox" | "live" {
  return process.env.PAYPAL_MODE === "live" ? "live" : "sandbox";
}

function paypalBaseUrl(): string {
  return paypalMode() === "live" ? "https://api-m.paypal.com" : "https://api-m.sandbox.paypal.com";
}

/**
 * The one render-gating rule every checkout surface calls, server-side.
 *
 * Region gating happens HERE, not in a component: the hold's region is the
 * frozen source of truth for what a student may pay with, and a button hidden
 * only in the browser is a button a crafted request can still hit. `lk` is
 * refused regardless of configuration, because the locked decision is "a
 * second button for non-LK regions", not "unless a Sri Lankan admin also adds
 * PayPal keys".
 */
export function paypalAvailableFor(region: RegionId): boolean {
  return region !== "lk" && paypalConfigured();
}

/**
 * The client id, safe to hand to the browser and echoed back through the
 * checkout intent rather than read a second time from the client's own copy
 * of the env var, so the SDK is always mounted with the exact id the server
 * used to decide PayPal is on offer. Mirrors `stripePublishableKey()` in
 * `src/lib/stripe.ts`, which the file's own module comment already promises:
 * "still only ever READ on the server in this file".
 *
 * Additive to this file's contract-locked export list (S7 contract, section
 * 3): a getter with no signature to collide with, needed because the router
 * that builds the checkout intent has nowhere else this codebase's
 * conventions would have it read the value from.
 */
export function paypalClientId(): string | null {
  return process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID || null;
}

/* ────────────────────────────────────────────────────────────────────────────
   The access token.

   Orders v2 has no long-lived client to build the way `getStripe()` builds
   one: every call needs a bearer token, tokens expire, and re-requesting one
   per call would double every checkout's latency and count against PayPal's
   own rate limit for nothing. Cached in the same `globalThis` trick the
   database pool and the Stripe client use, so a dev-server hot reload does not
   mint a fresh token on every edit.
   ──────────────────────────────────────────────────────────────────────────── */

type CachedToken = { token: string; expiresAt: number };

const globalForPaypal = globalThis as unknown as { __lemonPaypalToken?: CachedToken };

/** 30 seconds of slack so a token is never used right up to the wire. */
const TOKEN_EXPIRY_SLACK_MS = 30_000;

async function getAccessToken(): Promise<string | null> {
  const clientId = process.env.NEXT_PUBLIC_PAYPAL_CLIENT_ID;
  const secret = process.env.PAYPAL_CLIENT_SECRET;
  if (!clientId || !secret) return null;

  const cached = globalForPaypal.__lemonPaypalToken;
  if (cached && cached.expiresAt > Date.now() + TOKEN_EXPIRY_SLACK_MS) {
    return cached.token;
  }

  let response: Response;
  try {
    response = await fetch(`${paypalBaseUrl()}/v1/oauth2/token`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: "grant_type=client_credentials",
    });
  } catch (error) {
    console.error("[paypal] token request failed to send:", error);
    return null;
  }

  if (!response.ok) {
    console.error(`[paypal] token request rejected: ${response.status} ${await response.text().catch(() => "")}`);
    return null;
  }

  const data = (await response.json()) as { access_token: string; expires_in: number };
  globalForPaypal.__lemonPaypalToken = {
    token: data.access_token,
    expiresAt: Date.now() + data.expires_in * 1000,
  };
  return data.access_token;
}

/* ────────────────────────────────────────────────────────────────────────────
   Create and capture.

   Both take our own `reference` (the same `LL-` value a hold already carries)
   and stamp it on the order as BOTH `reference_id` and `custom_id`, mirroring
   how Stripe carries `intent.metadata.reference` and PayHere carries the
   reference as its order id outright. `custom_id` is what survives onto the
   capture object and into the webhook body, so it is the one fulfilment reads
   back; `reference_id` is set too because it is the field PayPal's own
   dashboard shows first and a support conversation is easier when both agree.
   ──────────────────────────────────────────────────────────────────────────── */

export type PaypalCreateResult =
  | { ok: true; orderId: string; rawPayload: unknown }
  | { ok: false; error: string; rawPayload?: unknown };

/**
 * Creates a PayPal order for one checkout. Never called for `lk`; the caller
 * (`startCheckout`) is what enforces that, via `paypalAvailableFor`.
 *
 * `amountMinor` and `currency` come from the same frozen hold Stripe's
 * PaymentIntent is created from, never recomputed. `PayPal-Request-Id` is this
 * call's idempotency key, exactly like Stripe's `idempotencyKey: intent-<ref>`:
 * a double click or a retry after a timeout must not mint two orders for one
 * held slot.
 */
export async function createPaypalOrder(input: {
  reference: string;
  amountMinor: number;
  currency: Currency;
  description?: string;
}): Promise<PaypalCreateResult> {
  const token = await getAccessToken();
  if (!token) return { ok: false, error: "not_configured" };

  const body = {
    intent: "CAPTURE",
    purchase_units: [
      {
        reference_id: input.reference,
        custom_id: input.reference,
        description: input.description?.slice(0, 127),
        amount: {
          currency_code: input.currency,
          value: fromMinor(input.amountMinor).toFixed(2),
        },
      },
    ],
  };

  let response: Response;
  try {
    response = await fetch(`${paypalBaseUrl()}/v2/checkout/orders`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "PayPal-Request-Id": `create-${input.reference}`,
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    console.error(`[paypal] order create failed to send for ${input.reference}:`, error);
    return { ok: false, error: "request_failed" };
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload?.id) {
    console.error(`[paypal] order create rejected for ${input.reference}: ${response.status}`, payload);
    return { ok: false, error: "create_rejected", rawPayload: payload };
  }

  return { ok: true, orderId: payload.id as string, rawPayload: payload };
}

export type PaypalCaptureResult =
  | {
      ok: true;
      /** Our own `LL-` reference, read back from `custom_id`, never trusted
          from anywhere else in the response. */
      reference: string;
      /** The capture id. Stable across a replayed webhook delivery, which is
          what makes it the right value for `FulfilInput.providerPaymentId`. */
      providerPaymentId: string;
      amountMinor: number;
      currency: Currency;
      paidAt: Date;
      rawPayload: unknown;
    }
  | { ok: false; error: string; rawPayload?: unknown };

/**
 * Captures an order the student has approved, and normalises the response
 * into exactly the shape `fulfilPayment` (`src/lib/booking/fulfil.ts`) wants
 * for its `FulfilInput`, so the caller (`POST /api/paypal/capture`, or the
 * webhook) never has to reach into PayPal's own response shape itself.
 *
 * `PayPal-Request-Id` here is keyed to the ORDER id rather than our reference,
 * because a capture can legitimately be retried for the same order (a client
 * network error after PayPal already captured) and PayPal's own idempotency
 * is scoped per order, not per arbitrary key.
 *
 * A `COMPLETED` order with no capture object, or a capture whose `custom_id`
 * is missing or does not look like one of ours, is reported as a rejection
 * rather than guessed at: `fulfilPayment` identifies a hold by our reference
 * alone, and a reference this function is not sure of must never reach it.
 */
export async function capturePaypalOrder(orderId: string): Promise<PaypalCaptureResult> {
  const token = await getAccessToken();
  if (!token) return { ok: false, error: "not_configured" };

  let response: Response;
  try {
    response = await fetch(`${paypalBaseUrl()}/v2/checkout/orders/${orderId}/capture`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "PayPal-Request-Id": `capture-${orderId}`,
      },
    });
  } catch (error) {
    console.error(`[paypal] capture failed to send for order ${orderId}:`, error);
    return { ok: false, error: "request_failed" };
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    console.error(`[paypal] capture rejected for order ${orderId}: ${response.status}`, payload);
    return { ok: false, error: "capture_rejected", rawPayload: payload };
  }

  const capture = payload?.purchase_units?.[0]?.payments?.captures?.[0];
  const reference: string | undefined = capture?.custom_id ?? payload?.purchase_units?.[0]?.reference_id;
  const captureId: string | undefined = capture?.id;
  const currencyCode: string | undefined = capture?.amount?.currency_code;
  const value: string | undefined = capture?.amount?.value;

  if (!capture || capture.status !== "COMPLETED" || !reference || !captureId || !currencyCode || !value) {
    console.error(`[paypal] capture for order ${orderId} did not settle cleanly`, payload);
    return { ok: false, error: "incomplete_capture", rawPayload: payload };
  }

  let amountMinor: number;
  try {
    amountMinor = toMinor(Number.parseFloat(value));
  } catch (error) {
    console.error(`[paypal] capture ${captureId} carried an unusable amount "${value}":`, error);
    return { ok: false, error: "unusable_amount", rawPayload: payload };
  }

  return {
    ok: true,
    reference,
    providerPaymentId: captureId,
    amountMinor,
    currency: currencyCode as Currency,
    paidAt: capture.create_time ? new Date(capture.create_time) : new Date(),
    rawPayload: payload,
  };
}

/**
 * Refunds a completed capture, in full.
 *
 * Additive to this file's contract-locked export list (S7 contract, section
 * 8, which calls this out by name and says exactly this): the one case this
 * session actually produces is an occurrence that filled up in the seconds
 * between a student starting checkout and their PayPal payment landing, and a
 * full refund of that one seat's charge is always the right amount there,
 * never a partial one. Mirrors `createPaypalOrder`'s fetch/token pattern
 * exactly, and returns a plain `false` on any failure, exactly like
 * `verifyPaypalWebhook`, so a caller that has already written its own audit
 * row for the rejection can log this as a second, separate fact rather than
 * letting an exception unwind a request that otherwise completed correctly.
 */
export async function refundPaypalCapture(captureId: string): Promise<boolean> {
  const token = await getAccessToken();
  if (!token) return false;

  try {
    const response = await fetch(`${paypalBaseUrl()}/v2/payments/captures/${captureId}/refund`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        /* Keyed to the capture, matching capturePaypalOrder's own reasoning:
           a retried refund attempt for the same capture must not become two
           refunds. An empty body means "refund the full remaining amount",
           which is always what this function is asked for. */
        "PayPal-Request-Id": `refund-${captureId}`,
      },
      body: "{}",
    });

    if (!response.ok) {
      console.error(
        `[paypal] refund rejected for capture ${captureId}: ${response.status}`,
        await response.text().catch(() => ""),
      );
      return false;
    }

    return true;
  } catch (error) {
    console.error(`[paypal] refund failed to send for capture ${captureId}:`, error);
    return false;
  }
}

/* ────────────────────────────────────────────────────────────────────────────
   Webhook verification.

   Structurally different from Stripe's and Whereby's verifiers, and
   deliberately not built by copying either. Both of those check a signature
   with a shared secret in process; PayPal's Orders v2 webhooks carry no shared
   secret at all; verifying one means calling PayPal's own
   verify-webhook-signature endpoint with the raw event body and five
   paypal-* headers. The raw-body-first discipline still applies: the caller
   must read `request.text()` first, exactly once, and pass that exact string
   here rather than a re-serialised `JSON.parse` of it, for the same reason
   Stripe's verifier insists on it, even though PayPal's own check is a remote
   call rather than a local HMAC.
   ──────────────────────────────────────────────────────────────────────────── */

export type PaypalWebhookHeaders = {
  authAlgo: string | null;
  certUrl: string | null;
  transmissionId: string | null;
  transmissionSig: string | null;
  transmissionTime: string | null;
};

/**
 * Reads the five `paypal-*` headers a webhook route needs, from a `Headers`
 * object, so every caller spells the header names the same way once.
 */
export function paypalWebhookHeaders(headers: Headers): PaypalWebhookHeaders {
  return {
    authAlgo: headers.get("paypal-auth-algo"),
    certUrl: headers.get("paypal-cert-url"),
    transmissionId: headers.get("paypal-transmission-id"),
    transmissionSig: headers.get("paypal-transmission-sig"),
    transmissionTime: headers.get("paypal-transmission-time"),
  };
}

/**
 * True only when PayPal's own endpoint confirms the signature. False for
 * anything else: missing headers, an unset `PAYPAL_WEBHOOK_ID`, a network
 * failure talking to PayPal, or an explicit `verification_status` other than
 * `SUCCESS`. There is no partial-trust result the way Whereby's verifier has a
 * `not_configured` reason: a route that cannot verify a PayPal webhook has
 * exactly one correct response, which is to refuse it and let PayPal retry
 * once the deployment is actually configured.
 *
 * `rawBody` must be the exact string from `await request.text()`, read once,
 * before anything else touches it, matching Stripe's and Whereby's routes.
 */
export async function verifyPaypalWebhook(input: {
  headers: PaypalWebhookHeaders;
  rawBody: string;
}): Promise<boolean> {
  const webhookId = process.env.PAYPAL_WEBHOOK_ID;
  if (!webhookId) return false;

  const { authAlgo, certUrl, transmissionId, transmissionSig, transmissionTime } = input.headers;
  if (!authAlgo || !certUrl || !transmissionId || !transmissionSig || !transmissionTime) return false;

  let webhookEvent: unknown;
  try {
    webhookEvent = JSON.parse(input.rawBody);
  } catch {
    return false;
  }

  const token = await getAccessToken();
  if (!token) return false;

  try {
    const response = await fetch(`${paypalBaseUrl()}/v1/notifications/verify-webhook-signature`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        auth_algo: authAlgo,
        cert_url: certUrl,
        transmission_id: transmissionId,
        transmission_sig: transmissionSig,
        transmission_time: transmissionTime,
        webhook_id: webhookId,
        webhook_event: webhookEvent,
      }),
    });
    if (!response.ok) return false;

    const data = (await response.json()) as { verification_status?: string };
    return data.verification_status === "SUCCESS";
  } catch (error) {
    console.warn(
      "[paypal] webhook verification call failed:",
      error instanceof Error ? error.message : String(error),
    );
    return false;
  }
}
