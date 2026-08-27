"use client";

import { useState } from "react";
import Script from "next/script";
import { useRouter } from "next/navigation";
import { Lock } from "lucide-react";
import { FormNotice } from "@/components/auth/auth-card";
import { Button, ButtonLink } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import type { PayHereCheckoutPayload } from "@/lib/booking/api-types";

/**
 * Paying through PayHere, for Sri Lanka.
 *
 * PayHere's own script opens the payment window; this component loads it,
 * because the retired single-tutor wizard was the only place on the site that
 * ever did and it is being deleted.
 *
 * Everything in `payload` was built and SIGNED on the server: the merchant id,
 * the order id, the amount string and the hash all come from the checkout
 * intent, and the amount is in MAJOR units because that is what PayHere hashes.
 * Nothing here recomputes any of it. Changing a number in the browser would
 * simply break the hash, which is the point.
 *
 * `onCompleted` fires in the browser and is not evidence of anything. The
 * booking is written by /api/payhere/notify, which PayHere calls server to
 * server with its own signature. All this callback does is move the reader to
 * the confirmed page so the poll can tell them what happened.
 */

export type PayHerePaymentProps = {
  payload: PayHereCheckoutPayload;
  reference: string;
  amountLabel: string;
};

export function PayHerePayment({ payload, reference, amountLabel }: PayHerePaymentProps) {
  const router = useRouter();

  const [scriptReady, setScriptReady] = useState(false);
  const [scriptFailed, setScriptFailed] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirmedHref = `/checkout/confirmed/${reference}`;

  function pay() {
    const payhere = window.payhere;
    if (!payhere) {
      setScriptFailed(true);
      return;
    }

    setError(null);
    setPaying(true);

    payhere.onCompleted = () => {
      /* Deliberately not "you are booked". PayHere has told the browser it is
         done; our notify handler is what turns that into rows. */
      router.push(confirmedHref);
    };

    payhere.onDismissed = () => {
      setPaying(false);
      setError("The payment window was closed. Nothing has been charged, and your time is still held.");
    };

    payhere.onError = (message) => {
      setPaying(false);
      setError(message || "PayHere could not complete the payment. Please try again.");
    };

    payhere.startPayment({
      sandbox: payload.sandbox,
      merchant_id: payload.merchantId,
      return_url: payload.returnUrl,
      cancel_url: payload.cancelUrl,
      notify_url: payload.notifyUrl,
      order_id: payload.orderId,
      items: payload.items,
      amount: payload.amount,
      currency: payload.currency,
      hash: payload.hash,
      first_name: payload.firstName,
      last_name: payload.lastName,
      email: payload.email,
      phone: payload.phone,
      address: payload.address,
      city: payload.city,
      country: payload.country,
    });
  }

  return (
    <div>
      <Script
        src="https://www.payhere.lk/lib/payhere.js"
        strategy="afterInteractive"
        onReady={() => setScriptReady(true)}
        onError={() => setScriptFailed(true)}
      />

      {error ? <FormNotice>{error}</FormNotice> : null}

      {scriptFailed ? (
        <Notice tone="warn" title="PayHere did not load">
          <p>
            The payment window could not start. This is usually a blocked script or a patchy
            connection. Refresh the page and try again, and nothing will have been charged.
          </p>
          <p className="mt-3">
            <ButtonLink href={confirmedHref} variant="outline" size="sm">
              Check your booking
            </ButtonLink>
          </p>
        </Notice>
      ) : (
        <>
          <p className="text-[0.9375rem] leading-relaxed text-ink-700">
            PayHere opens in a secure window on top of this page. You can pay by card, by bank, or
            with a wallet, in rupees.
          </p>

          <div className="mt-6">
            <Button type="button" onClick={pay} disabled={!scriptReady || paying}>
              {paying ? "Waiting for PayHere" : `Pay ${amountLabel} with PayHere`}
            </Button>
          </div>

          <p className="mt-4 flex items-center gap-2 text-[0.8rem] text-ink-400">
            <Lock className="size-3.5" />
            Card details go straight to PayHere. They never touch Lemon Learning.
          </p>
        </>
      )}
    </div>
  );
}
