"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { loadStripe, type Stripe } from "@stripe/stripe-js";
import { Elements, PaymentElement, useElements, useStripe } from "@stripe/react-stripe-js";
import { Lock } from "lucide-react";
import { FormNotice } from "@/components/auth/auth-card";
import { Button, ButtonLink } from "@/components/ui/button";
import type { StripeCheckoutPayload } from "@/lib/booking/order-checkout";

/**
 * Paying by card, through Stripe Elements.
 *
 * The one thing to hold on to here: this component cannot confirm a booking
 * and does not try to. `confirmPayment` talks to Stripe, Stripe tells our
 * webhook, and the webhook writes the rows. Whatever the browser is told, the
 * reader is sent to /checkout/confirmed/<reference>, which polls the server
 * and reports what actually exists. The old flow created the booking from the
 * success callback in the browser, which is precisely how bookings went
 * missing when a tab was closed a second too early.
 *
 * `redirect: "if_required"` means a plain card finishes in place and only a
 * method that genuinely needs a bank page leaves the site. Both endings land
 * on the same confirmed page: the redirect one through `return_url`, the
 * in-place one through the push below.
 */

/*
 * loadStripe injects a script tag and must not run again on every render.
 * Keyed by publishable key rather than held in one variable, so a key change
 * between environments cannot hand back the wrong Stripe object.
 */
const stripeByKey = new Map<string, Promise<Stripe | null>>();

function stripeFor(publishableKey: string): Promise<Stripe | null> {
  const cached = stripeByKey.get(publishableKey);
  if (cached) return cached;
  const loading = loadStripe(publishableKey);
  stripeByKey.set(publishableKey, loading);
  return loading;
}

export type StripePaymentProps = {
  payload: StripeCheckoutPayload;
  reference: string;
  /** "LKR 4,500". Shown on the button so the reader sees it as they commit. */
  amountLabel: string;
  /**
   * Where a successful (or unclear) payment sends the reader. Defaults to
   * `/checkout/confirmed/<reference>` for every existing caller (group and
   * offer checkout), which pass nothing and keep today's behaviour exactly.
   * S9's course-order checkout is the first caller to pass its own,
   * `/account/orders/<reference>`, since `/checkout/confirmed` stays reserved
   * for the gig/group/offer flows.
   */
  confirmedHref?: string;
};

export function StripePayment({ payload, reference, amountLabel, confirmedHref }: StripePaymentProps) {
  const stripePromise = useMemo(
    () => stripeFor(payload.publishableKey),
    [payload.publishableKey],
  );

  return (
    <Elements
      stripe={stripePromise}
      options={{
        clientSecret: payload.clientSecret,
        appearance: {
          /* Stripe's own fields, dressed to match the site's field kit:
             12px corners, warm white, pine focus. No dark variant, because
             the site has no dark theme to match. */
          theme: "stripe",
          variables: {
            colorPrimary: "#1d5c3f",
            colorBackground: "#ffffff",
            colorText: "#1b2420",
            colorDanger: "#b91c1c",
            fontFamily: "var(--font-sans), system-ui, sans-serif",
            borderRadius: "12px",
            spacingUnit: "4px",
          },
        },
      }}
    >
      <StripeForm
        payload={payload}
        reference={reference}
        amountLabel={amountLabel}
        confirmedHref={confirmedHref}
      />
    </Elements>
  );
}

function StripeForm({ payload, reference, amountLabel, confirmedHref }: StripePaymentProps) {
  const stripe = useStripe();
  const elements = useElements();
  const router = useRouter();

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /* Set when something went wrong that the reader cannot simply retry. The
     server may still know more than we do, so we offer the way to ask it. */
  const [checkStatus, setCheckStatus] = useState(false);
  const [ready, setReady] = useState(false);

  const resolvedConfirmedHref = confirmedHref ?? `/checkout/confirmed/${reference}`;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!stripe || !elements || submitting) return;

    setSubmitting(true);
    setError(null);
    setCheckStatus(false);

    const result = await stripe.confirmPayment({
      elements,
      confirmParams: { return_url: payload.returnUrl },
      redirect: "if_required",
    });

    if (result.error) {
      /*
       * Two kinds of failure, and they deserve different endings.
       *
       * A card error or a validation error is the reader's to fix: the card
       * was declined or a field is wrong, no money moved, and the honest
       * thing is to say so and leave them on the form. Anything else is ours
       * or Stripe's, and we genuinely do not know whether a charge started,
       * so we point at the confirmed page rather than assert that nothing
       * happened.
       */
      const recoverable =
        result.error.type === "card_error" || result.error.type === "validation_error";

      setError(
        result.error.message ??
          (recoverable
            ? "That card was declined. Please check the details or try another card."
            : "We could not finish the payment just now."),
      );
      setCheckStatus(!recoverable);
      setSubmitting(false);
      return;
    }

    /*
     * No error. This is NOT proof the lesson is booked: the PaymentIntent may
     * still be processing, and the rows are written by the webhook either way.
     * The confirmed page asks the server and says what is true.
     */
    router.push(resolvedConfirmedHref);
  }

  return (
    <form onSubmit={onSubmit}>
      {error ? <FormNotice>{error}</FormNotice> : null}

      <PaymentElement onReady={() => setReady(true)} options={{ layout: "tabs" }} />

      <div className="mt-6 flex flex-wrap items-center gap-3">
        <Button type="submit" disabled={!stripe || !elements || !ready || submitting}>
          {submitting ? "Taking payment" : `Pay ${amountLabel}`}
        </Button>
        {checkStatus ? (
          <ButtonLink href={resolvedConfirmedHref} variant="outline">
            Check your booking
          </ButtonLink>
        ) : null}
      </div>

      <p className="mt-4 flex items-center gap-2 text-[0.8rem] text-ink-400">
        <Lock className="size-3.5" />
        Card details go straight to Stripe. They never touch Lemon Learning.
      </p>
    </form>
  );
}
