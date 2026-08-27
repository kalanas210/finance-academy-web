"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, Gift } from "lucide-react";
import { FormNotice } from "@/components/auth/auth-card";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import type {
  CheckoutErrorResponse,
  CheckoutStatusResponse,
  SimulatedCheckoutPayload,
} from "@/lib/booking/api-types";

/**
 * The two checkouts with no card in them.
 *
 * `simulated` means no payment keys are configured for this region, so the
 * flow runs in the labelled keyless mode the brief asks every integration to
 * degrade into. It is said plainly and it is not dressed up as a real payment:
 * a demo that looks like a charge is how somebody ends up believing money
 * moved.
 *
 * `manual` means the teacher priced this lesson at zero for this region, so
 * there is genuinely nothing to charge. That one is good news and reads like
 * it.
 *
 * Both confirm through the same endpoint, which is the same `fulfilPayment`
 * the Stripe webhook and the PayHere notify handler call. Identical rows,
 * identical emails. The button below does not write anything: it asks the
 * server to, and the server re-checks that this reference is this student's
 * and that no real provider has since been configured.
 */

export type SimulatedPaymentProps = {
  payload: SimulatedCheckoutPayload;
  reference: string;
  amountLabel: string;
  /** True when the lesson is genuinely free, rather than keyless-simulated. */
  free: boolean;
};

export function SimulatedPayment({ payload, reference, amountLabel, free }: SimulatedPaymentProps) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const confirmedHref = `/checkout/confirmed/${reference}`;

  async function confirm() {
    if (submitting) return;
    setSubmitting(true);
    setError(null);

    try {
      const response = await fetch(payload.confirmUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as CheckoutErrorResponse | null;
        setError(
          body?.message ??
            "We could not finish this booking just now. Your time is still held, so please try again.",
        );
        setSubmitting(false);
        return;
      }

      /* The endpoint answers 200 for every fulfilment outcome, so a refusal
         arrives here as a state rather than as an HTTP error. Reading it is
         still worth doing: a `taken` answer belongs on the page the reader is
         already looking at, not two navigations later. */
      const body = (await response.json()) as CheckoutStatusResponse;

      if (body.state === "taken" || body.state === "failed" || body.state === "expired") {
        setError(body.message);
        setSubmitting(false);
        return;
      }

      router.push(confirmedHref);
    } catch {
      setError(
        "We could not reach the server. Nothing has been charged, and your time is still held.",
      );
      setSubmitting(false);
    }
  }

  return (
    <div>
      {error ? <FormNotice>{error}</FormNotice> : null}

      {free ? (
        <Notice tone="ok" icon={Gift} title="This lesson is free">
          <p>
            {amountLabel} is what your teacher has set for this lesson in your region, so there is
            nothing to pay. Confirm below and the time is yours.
          </p>
        </Notice>
      ) : (
        <Notice tone="warn" icon={CircleAlert} title="Simulated payment, no money moves">
          <p>{payload.reason}</p>
          <p className="mt-3">
            Confirming below books the lesson exactly as a real payment would, and marks the
            payment as simulated. No card is charged, nothing is taken from any account, and no
            money reaches your teacher.
          </p>
        </Notice>
      )}

      <div className="mt-6">
        <Button type="button" onClick={confirm} disabled={submitting}>
          {submitting
            ? "Confirming"
            : free
              ? "Confirm this free lesson"
              : "Confirm the simulated payment"}
        </Button>
      </div>
    </div>
  );
}
