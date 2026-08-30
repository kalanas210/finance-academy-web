"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CircleCheck, Clock3, Mail } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import type { CheckoutStatusResponse } from "@/lib/booking/api-types";

/**
 * The waiting screen, for the seconds between a payment and its webhook.
 *
 * The browser never writes a booking, so at the moment a student is redirected
 * back there may be nothing to show them yet: Stripe's webhook and PayHere's
 * notify call arrive on their own schedule, and either can lose a race with a
 * redirect. There is no push channel until chat brings Server-Sent Events, so
 * this asks the server every couple of seconds and reports what it finds.
 *
 * It is safe to walk away from. The rows are written by the webhook whether or
 * not this tab is open, and the receipt is emailed either way, so giving up
 * after ninety seconds costs the reader nothing but the live update.
 *
 * The parent page is a server component that already looked for the booking
 * and did not find one. When this poll sees `confirmed`, it asks that page to
 * render again rather than painting its own receipt, so there is exactly one
 * definition of what a confirmed booking looks like.
 */

const POLL_INTERVAL_MS = 2_000;
const POLL_WINDOW_MS = 90_000;

export function ConfirmedPanel({ reference }: { reference: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<CheckoutStatusResponse | null>(null);
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = Date.now() + POLL_WINDOW_MS;

    async function tick() {
      try {
        const response = await fetch(`/api/checkout/${encodeURIComponent(reference)}/status`, {
          cache: "no-store",
        });

        if (cancelled) return;

        if (response.ok) {
          const body = (await response.json()) as CheckoutStatusResponse;
          if (cancelled) return;
          setStatus(body);

          if (body.state === "confirmed") {
            /* Hand back to the server page, which renders the real receipt. */
            router.refresh();
            return;
          }

          /* Terminal answers. Retrying cannot make a taken slot free again or
             a payment that never landed land. */
          if (body.state === "taken" || body.state === "failed") return;
        }

        /* A 404 says nothing about whether the reference exists, by design.
           Early in the flow it simply means there is nothing to report yet, so
           it is treated the same as a pending answer. */
      } catch {
        /* A dropped request on a train is not news. Try again on the next
           tick, and the deadline still ends it. */
      }

      if (cancelled) return;

      if (Date.now() >= deadline) {
        setGaveUp(true);
        return;
      }

      timer = setTimeout(tick, POLL_INTERVAL_MS);
    }

    void tick();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [reference, router]);

  if (status && (status.state === "taken" || status.state === "failed")) {
    return (
      <Notice
        tone="warn"
        icon={Clock3}
        title={status.state === "taken" ? "That time or seat was taken" : "This checkout did not complete"}
      >
        <p>{status.message}</p>
        <p className="mt-4 flex flex-wrap gap-3">
          <ButtonLink href="/teachers" size="sm">
            Find another time
          </ButtonLink>
          <ButtonLink href="/account/bookings" variant="outline" size="sm">
            Your bookings
          </ButtonLink>
        </p>
      </Notice>
    );
  }

  if (status?.state === "confirmed") {
    return (
      <Notice tone="ok" icon={CircleCheck} title="Your lesson is booked">
        <p>{status.message}</p>
        <p className="mt-4">
          <ButtonLink href={status.bookingHref ?? "/account/bookings"} size="sm">
            See your booking
          </ButtonLink>
        </p>
      </Notice>
    );
  }

  if (gaveUp) {
    return (
      <Notice tone="warn" icon={Mail} title="Still confirming">
        <p>
          Your payment is with us and we are waiting on the last confirmation. This can take a few
          minutes at busy times. Nothing more is needed from you: as soon as it lands, the lesson
          appears on your bookings page and your receipt is emailed.
        </p>
        <p className="mt-4 flex flex-wrap gap-3">
          <ButtonLink href="/account/bookings" size="sm">
            Your bookings
          </ButtonLink>
        </p>
      </Notice>
    );
  }

  return (
    <Notice tone="info" icon={Clock3} title="Confirming your payment">
      <p>
        {status?.message ??
          "This page updates on its own. You can leave it safely, and your receipt is emailed either way."}
      </p>
      <p className="mt-4 flex items-center gap-2 text-[0.85rem] text-ink-400">
        <span className="size-1.5 animate-pulse rounded-full bg-brand-400" />
        Checking with the payment provider
      </p>
    </Notice>
  );
}
