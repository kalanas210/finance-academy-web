"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { PayPalButtons, PayPalScriptProvider } from "@paypal/react-paypal-js";
import { Lock } from "lucide-react";
import { FormNotice } from "@/components/auth/auth-card";
import { ButtonLink } from "@/components/ui/button";
import type { PayPalCaptureResponse, PayPalCheckoutPayload, PayPalCreateOrderResponse } from "@/lib/booking/api-types";

/**
 * Paying with PayPal, beside the card form.
 *
 * Two things this component deliberately does not do, mirroring the same two
 * rules `StripePayment` follows.
 *
 * It does not decide what anything costs. `payload.currency` is only what the
 * SDK needs to render its own button before an order exists; the real figure
 * is set server-side, from the hold, the moment `createOrder` below calls
 * `/api/paypal/create`.
 *
 * It does not write a booking. `onApprove` calls `/api/paypal/capture`, which
 * captures the order AND runs it through `fulfilPayment`, the same writer
 * every other provider uses, before this component ever learns whether it
 * worked. Whatever the response says, the reader is sent to
 * `/checkout/confirmed/<reference>`, which asks the server and reports what
 * is actually true, exactly like the Stripe and PayHere buttons already do.
 *
 * The PayPal SDK script is mounted fresh for this one button rather than
 * shared globally: `<PayPalScriptProvider>` is cheap to mount per checkout,
 * and a checkout page is the only place on this site that ever needs it.
 */

export type PayPalPaymentProps = {
  payload: PayPalCheckoutPayload;
  reference: string;
  /** "LKR 4,500". Shown beside the button so the reader sees it before they commit. */
  amountLabel: string;
};

export function PayPalPayment({ payload, reference, amountLabel }: PayPalPaymentProps) {
  const router = useRouter();

  const [error, setError] = useState<string | null>(null);
  /* Set when PayPal itself says the payment is done but our own response says
     otherwise, or when the request to find out failed outright. The server
     may know more than this component does either way, so the honest move is
     to offer the page that actually asks it. */
  const [checkStatus, setCheckStatus] = useState(false);

  const confirmedHref = `/checkout/confirmed/${reference}`;

  return (
    <div className="mt-6 border-t border-line pt-6">
      <p className="text-[0.85rem] text-ink-500">Or pay with PayPal</p>

      {error ? (
        <div className="mt-3">
          <FormNotice>{error}</FormNotice>
        </div>
      ) : null}

      <div className="mt-3">
        <PayPalScriptProvider
          options={{ clientId: payload.clientId, currency: payload.currency, intent: "capture" }}
        >
          <PayPalButtons
            style={{ layout: "horizontal", color: "gold", shape: "rect", label: "paypal" }}
            forceReRender={[reference]}
            createOrder={async () => {
              setError(null);
              setCheckStatus(false);

              const response = await fetch("/api/paypal/create", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ reference }),
              });

              if (!response.ok) {
                const body = (await response.json().catch(() => null)) as { error?: string } | null;
                /* Thrown, not returned: the SDK's own contract for createOrder
                   is a rejected promise on failure, which is what routes
                   control to onError below rather than trying to open a
                   PayPal window with no order behind it. */
                throw new Error(body?.error ?? "We could not start PayPal just now.");
              }

              const body = (await response.json()) as PayPalCreateOrderResponse;
              return body.orderId;
            }}
            onApprove={async (data) => {
              const response = await fetch("/api/paypal/capture", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ orderId: data.orderID }),
              });

              const body = (await response.json().catch(() => null)) as PayPalCaptureResponse | null;

              if (body?.ok) {
                router.push(confirmedHref);
                return;
              }

              setError(
                body?.message ??
                  "We could not confirm this payment with PayPal. Please check your booking below.",
              );
              setCheckStatus(true);
            }}
            onError={() => {
              setError(
                "PayPal could not complete the payment. Nothing has been charged, and your time is still held.",
              );
            }}
            onCancel={() => {
              /* The reader closed the PayPal window without approving. Nothing
                 happened on either side, so there is nothing to say. */
              setError(null);
            }}
          />
        </PayPalScriptProvider>
      </div>

      {checkStatus ? (
        <p className="mt-3">
          <ButtonLink href={confirmedHref} variant="outline" size="sm">
            Check your booking
          </ButtonLink>
        </p>
      ) : null}

      <p className="mt-4 flex items-center gap-2 text-[0.8rem] text-ink-400">
        <Lock className="size-3.5" />
        PayPal handles your payment details for {amountLabel}. They never touch Lemon Learning.
      </p>
    </div>
  );
}
