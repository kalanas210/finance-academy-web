import "server-only";
import { createHash } from "node:crypto";

/**
 * PayHere checkout signing. Sandbox and live differ only by the `sandbox` flag
 * and which merchant credentials are configured.
 * https://support.payhere.lk/api-&-mobile-sdk/checkout-api
 */

const md5 = (value: string) => createHash("md5").update(value).digest("hex").toUpperCase();

export function payhereConfigured() {
  return Boolean(process.env.PAYHERE_MERCHANT_ID && process.env.PAYHERE_MERCHANT_SECRET);
}

export function isSandbox() {
  return process.env.PAYHERE_MODE !== "live";
}

/** PayHere compares against exactly two decimal places, no thousands separator. */
export function formatAmount(amount: number) {
  return amount.toFixed(2);
}

export function checkoutHash({
  orderId,
  amount,
  currency,
}: {
  orderId: string;
  amount: number;
  currency: string;
}) {
  const merchantId = process.env.PAYHERE_MERCHANT_ID as string;
  const secret = process.env.PAYHERE_MERCHANT_SECRET as string;
  return md5(merchantId + orderId + formatAmount(amount) + currency + md5(secret));
}

/** Verifies the server-to-server notification PayHere posts after payment. */
export function verifyNotification(payload: {
  merchant_id: string;
  order_id: string;
  payhere_amount: string;
  payhere_currency: string;
  status_code: string;
  md5sig: string;
}) {
  const secret = process.env.PAYHERE_MERCHANT_SECRET;
  if (!secret) return false;

  const expected = md5(
    payload.merchant_id +
      payload.order_id +
      payload.payhere_amount +
      payload.payhere_currency +
      payload.status_code +
      md5(secret),
  );
  return expected === payload.md5sig?.toUpperCase();
}

export const PAYHERE_STATUS = {
  SUCCESS: "2",
  PENDING: "0",
  CANCELED: "-1",
  FAILED: "-2",
  CHARGEBACK: "-3",
} as const;
