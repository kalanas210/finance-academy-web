"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { CalendarDays, Clock3, Loader2 } from "lucide-react";

import {
  bookingDateLabel,
  bookingTimeLabel,
  timezoneNote,
} from "@/components/bookings/booking-list";
import { PayHerePayment } from "@/components/checkout/payhere-payment";
import { SimulatedPayment } from "@/components/checkout/simulated-payment";
import { StripePayment } from "@/components/checkout/stripe-payment";
import { Button } from "@/components/ui/button";
import { Notice, Panel } from "@/components/ui/panel";
import { isValidTimezone } from "@/lib/booking/timezones";
import type {
  OfferCheckoutErrorResponse,
  OfferCheckoutResponse,
} from "@/lib/chat/offer-checkout";

/**
 * Paying for a custom plan.
 *
 * The whole flow is one step, because every decision was already made: the
 * teacher chose the sessions, the times and the price, and the student chose to
 * accept. So this component asks the server to reserve the times and hand back
 * a way to pay, and then renders whichever payment form the SERVER picked.
 *
 * ── What it does not do ──────────────────────────────────────────────────────
 *
 * It does not know what anything costs. The total on screen came back from the
 * accept endpoint, which read it off the offer row. It does not choose a
 * provider; `intent.provider` says which the server froze onto the reservation.
 * And it does not write a booking: the bookings are created by the payment
 * webhook, one per session, through the same `fulfilPayment` a single lesson
 * goes through.
 *
 * ── Why it posts on mount ────────────────────────────────────────────────────
 *
 * Arriving here IS the accept: the student pressed "Accept and pay" on the card
 * in their thread. Making them press a second button to reserve the times would
 * be a step that means nothing to them. The ref guard makes it exactly once per
 * mount, including under React's development double-invoke, and a reload is
 * harmless because `takeHold` reuses this student's own live reservations and
 * the provider intent carries an idempotency key.
 */

/* ── The browser's own clock ──────────────────────────────────────────────
   Read as an external store with an explicit server snapshot, the same way
   `checkout-flow.tsx` reads it and for the same reason: a lazy useState
   initialiser would produce different HTML on the server and in the browser,
   and setting it from an effect would be a cascading render. Those helpers are
   local to that file rather than exported, so these are its twins.
   ────────────────────────────────────────────────────────────────────────── */

function subscribeToNothing(): () => void {
  return () => {};
}

function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    return "";
  }
}

/**
 * The server snapshot, and it is `null` rather than `""` on purpose.
 *
 * `""` is a value `browserTimezone()` can genuinely return, when `Intl` throws.
 * A sentinel the browser can never produce is what lets the effect below tell
 * "the browser has not reported yet" apart from "the browser reported nothing",
 * which is the whole difference between waiting one render and waiting forever.
 */
function noTimezone(): null {
  return null;
}

export type OfferCheckoutFlowProps = {
  offerId: string;
  teacherName: string;
  sessionsCount: number;
  durationMinutes: number;
  /** Rendered on the server from the offer row, e.g. "NZ$260". */
  totalLabel: string;
  /** The region's default zone, used until the browser reports its own. */
  fallbackTimezone: string;
  /** Back to the thread the plan came from. */
  conversationHref: string;
};

export function OfferCheckoutFlow({
  offerId,
  teacherName,
  sessionsCount,
  durationMinutes,
  totalLabel,
  fallbackTimezone,
  conversationHref,
}: OfferCheckoutFlowProps) {
  const reportedZone = useSyncExternalStore<string | null>(
    subscribeToNothing,
    browserTimezone,
    noTimezone,
  );
  const timezone =
    reportedZone && isValidTimezone(reportedZone) ? reportedZone : fallbackTimezone;

  const [intent, setIntent] = useState<OfferCheckoutResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const [holdExpired, setHoldExpired] = useState(false);

  const started = useRef(false);

  const start = useCallback(async () => {
    setStarting(true);
    setError(null);
    setHoldExpired(false);

    try {
      const response = await fetch(`/api/chat/offers/${encodeURIComponent(offerId)}/accept`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        /* The only thing that travels up. Everything else is on the offer row. */
        body: JSON.stringify({ timezone }),
      });

      if (!response.ok) {
        const body = (await response
          .json()
          .catch(() => null)) as OfferCheckoutErrorResponse | null;
        setError(
          body?.message ??
            "We could not set this plan up for payment. Nothing has been charged.",
        );
        return;
      }

      setIntent((await response.json()) as OfferCheckoutResponse);
    } catch {
      setError("We could not reach the server. Nothing has been charged, so please try again.");
    } finally {
      setStarting(false);
    }
  }, [offerId, timezone]);

  useEffect(() => {
    /*
     * Once per mount, and never before the browser has reported its own zone.
     *
     * On a cold load `useSyncExternalStore` serves the server snapshot for the
     * hydration render, and this effect runs in that same commit. Starting there
     * would POST `fallbackTimezone`, the REGION's default ("UTC" for `global`),
     * and the `started` guard would then stop it ever running again with the
     * corrected value. That zone is not cosmetic: it goes onto every
     * `booking_holds.timezone` and from there onto every `bookings.timezone` of
     * the plan, so a student in New York opening this from the email link would
     * get four lessons stamped UTC and read all four hours out, on their
     * bookings page, in their calendar invitation and in the thread. S4's
     * single-lesson checkout escapes this only because it POSTs on a button
     * press, long after hydration.
     *
     * `null` is the server snapshot and nothing the browser can produce, so
     * React always re-renders once with the real value and this effect re-runs
     * with a new `start` identity. A browser where `Intl` throws reports "",
     * which is not null, and pays on the region's default as it should.
     */
    if (reportedZone === null || started.current) return;
    started.current = true;
    void start();
  }, [reportedZone, start]);

  const retry = useCallback(() => {
    started.current = true;
    void start();
  }, [start]);

  const onHoldExpired = useCallback(() => setHoldExpired(true), []);

  if (starting) {
    return (
      <Panel>
        <p className="flex items-center gap-3 text-[0.9375rem] text-ink-700">
          <Loader2 className="size-4 animate-spin text-brand-600" />
          {sessionsCount === 1
            ? `Holding your time with ${teacherName}`
            : `Holding your ${sessionsCount} times with ${teacherName}`}
        </p>
      </Panel>
    );
  }

  if (error || !intent) {
    return (
      <div className="grid gap-6">
        <Notice tone="warn" icon={Clock3} title="This plan could not be set up">
          <p>{error ?? "Something went wrong and nothing has been charged."}</p>
        </Notice>
        <div className="flex flex-wrap items-center gap-3">
          <Button type="button" onClick={retry}>
            Try again
          </Button>
          <Link
            href={conversationHref}
            className="text-[0.9rem] font-semibold text-brand-700 underline-offset-4 hover:underline"
          >
            Back to your messages
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_360px] xl:gap-10">
      <div className="min-w-0">
        <h2 className="text-[clamp(1.35rem,2.4vw,1.75rem)]">Pay for your plan</h2>
        <p className="mt-3 max-w-2xl text-[0.9375rem] leading-relaxed text-ink-500">
          {intent.totalLabel} for {intent.sessionsCount}{" "}
          {intent.sessionsCount === 1 ? "session" : "sessions"} of {durationMinutes} minutes with{" "}
          {teacherName}. Every session is booked as soon as the payment clears, and each one can be
          moved or cancelled on its own afterwards.
        </p>

        {holdExpired ? (
          <div className="mt-6">
            <Notice tone="warn" icon={Clock3} title="Your times were let go">
              <p>
                This page was open for a while, so the times have been released for other students.
                Nothing has been charged. Accepting the plan again takes a moment, as long as your
                teacher still offers those times.
              </p>
              <div className="mt-4">
                <Button type="button" size="sm" onClick={retry}>
                  Hold them again
                </Button>
              </div>
            </Notice>
          </div>
        ) : (
          <Panel className="mt-6">
            <PaymentPanel intent={intent} />
          </Panel>
        )}

        <p className="mt-8 text-[0.9rem]">
          <Link
            href={conversationHref}
            className="text-ink-500 transition-colors hover:text-ink-900"
          >
            Back to your messages
          </Link>
        </p>
      </div>

      {/* pin-tall carries its own media query, so it does nothing on a phone. */}
      <aside className="pin-tall grid content-start gap-6">
        <Panel title="Your sessions">
          <ul className="grid gap-2.5">
            {intent.sessions.map((session, index) => (
              <li
                key={session.reference}
                className="rounded-xl border border-line bg-canvas p-4"
              >
                <p className="flex items-center gap-2 text-[0.8rem] font-semibold text-ink-700">
                  <CalendarDays className="size-3.5 text-brand-600" />
                  Session {index + 1}
                </p>
                <p className="mt-1.5 text-[0.9rem] text-ink-900">
                  {sessionLabel(session.startsAt, intent.timezone)}
                </p>
              </li>
            ))}
          </ul>

          <p className="mt-3 text-[0.8rem] text-ink-400">{timezoneNote(intent.timezone)}</p>

          <div className="mt-6 flex items-end justify-between gap-4 border-t border-line pt-6">
            <div>
              <p className="text-[0.8rem] text-ink-400">Total</p>
              <p className="mt-1 text-[1.25rem] leading-none text-ink-900">{intent.totalLabel}</p>
            </div>
            <div className="text-right">
              <p className="text-[0.8rem] text-ink-400">Reference</p>
              <p className="mt-1 font-mono text-[0.85rem] text-ink-900">{intent.reference}</p>
            </div>
          </div>

          <div className="mt-4">
            {/* Keyed so a fresh reservation restarts the clock rather than
                inheriting the last one's remaining seconds. */}
            <HoldCountdown
              key={intent.expiresAt}
              expiresAt={intent.expiresAt}
              onExpired={onHoldExpired}
            />
          </div>
        </Panel>

        <p className="px-1 text-[0.8rem] leading-relaxed text-ink-400">
          Priced at {totalLabel} when your teacher sent this plan, and that is the figure being
          charged. Nothing is converted.
        </p>
      </aside>
    </div>
  );
}

/**
 * The right form for the provider the SERVER chose.
 *
 * `provider` is what says which, never the presence of a payload: a genuinely
 * free plan comes back as `manual` carrying the simulated payload, because it
 * confirms through the same endpoint and needs the same single button. The same
 * rule single-lesson checkout follows.
 */
function PaymentPanel({ intent }: { intent: OfferCheckoutResponse }) {
  if (intent.provider === "stripe" && intent.stripe) {
    return (
      <StripePayment
        payload={intent.stripe}
        reference={intent.reference}
        amountLabel={intent.totalLabel}
      />
    );
  }

  if (intent.provider === "payhere" && intent.payhere) {
    return (
      <PayHerePayment
        payload={intent.payhere}
        reference={intent.reference}
        amountLabel={intent.totalLabel}
      />
    );
  }

  if ((intent.provider === "simulated" || intent.provider === "manual") && intent.simulated) {
    return (
      <SimulatedPayment
        payload={intent.simulated}
        reference={intent.reference}
        amountLabel={intent.totalLabel}
        free={intent.provider === "manual"}
      />
    );
  }

  return (
    <Notice tone="warn" title="Payment is not available">
      <p>
        We could not set up a way to pay for this plan. Nothing has been charged. Please try again
        in a few minutes, and get in touch if it keeps happening.
      </p>
    </Notice>
  );
}

/** "Tuesday 3 September 2026, 5:30 PM", in the zone the reservation was made in. */
function sessionLabel(iso: string, timezone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return `${bookingDateLabel(at, timezone)}, ${bookingTimeLabel(at, timezone)}`;
}

/**
 * How long the times stay held.
 *
 * The server remains the authority: a payment that lands on a lapsed
 * reservation nobody else has taken over is still fulfilled, so this is a
 * prompt to hurry rather than a verdict on what happened.
 */
function HoldCountdown({
  expiresAt,
  onExpired,
}: {
  expiresAt: string;
  onExpired: () => void;
}) {
  const [remaining, setRemaining] = useState(() => remainingMs(expiresAt));
  /* onExpired swaps the whole panel, so it fires once rather than once a second
     for as long as the reader sits there. */
  const announced = useRef(false);

  useEffect(() => {
    const timer = setInterval(() => {
      const left = remainingMs(expiresAt);
      setRemaining(left);
      if (left <= 0 && !announced.current) {
        announced.current = true;
        onExpired();
      }
    }, 1_000);

    return () => clearInterval(timer);
  }, [expiresAt, onExpired]);

  if (remaining <= 0) {
    return <p className="text-[0.85rem] text-ink-500">These times have been let go.</p>;
  }

  const totalSeconds = Math.floor(remaining / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return (
    <p className="flex items-center gap-2 text-[0.85rem] text-ink-500">
      <Clock3 className="size-3.5 text-ink-400" />
      Held for {minutes}:{String(seconds).padStart(2, "0")}
    </p>
  );
}

function remainingMs(expiresAt: string): number {
  const at = Date.parse(expiresAt);
  if (Number.isNaN(at)) return 0;
  return at - Date.now();
}
