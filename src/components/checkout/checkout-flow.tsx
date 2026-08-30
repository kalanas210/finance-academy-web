"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, Clock3 } from "lucide-react";
import { FormNotice } from "@/components/auth/auth-card";
import { Field, TextArea } from "@/components/booking/fields";
import { CHECKOUT_STEPS, Stepper } from "@/components/booking/stepper";
import { Arrow, Button } from "@/components/ui/button";
import { Notice, Panel } from "@/components/ui/panel";
import type {
  AvailabilityResponse,
  CheckoutErrorResponse,
  CheckoutIntentResponse,
} from "@/lib/booking/api-types";
import type { Slot } from "@/lib/booking/slots";
import { isValidTimezone } from "@/lib/booking/timezones";
import { OrderSummary, formatDayLabel, formatTimeRange, formatZoneCaption } from "./order-summary";
import { PayHerePayment } from "./payhere-payment";
import { PayPalPayment } from "./paypal-payment";
import { SimulatedPayment } from "./simulated-payment";
import { SlotPicker } from "./slot-picker";
import { StripePayment } from "./stripe-payment";

/**
 * Booking one lesson: pick a time, say hello, pay.
 *
 * Three things this component deliberately does not do.
 *
 * It does not decide what anything costs. The price on screen was rendered by
 * the server from the gig row for the reader's region, and the amount actually
 * charged is derived again, server side, inside the checkout intent. Nothing
 * about money travels up from here.
 *
 * It does not decide what is bookable. The times come from the availability
 * endpoint, and the intent re-runs the same slot engine and refuses a start
 * that is not in the grid. A start typed into the request by hand is rejected,
 * not honoured.
 *
 * It does not write a booking. That is the whole point of the session: the
 * rows are created by the payment webhook, and this flow's last act is to send
 * the reader to a page that asks the server what happened.
 *
 * It also reads no query string. Everything it needs is a route segment, which
 * keeps it clear of the Suspense boundary that an unguarded useSearchParams
 * would demand at build time.
 */

/** Matches the server's own cap, so the reader is told before they are cut off. */
const NOTE_MAX_LENGTH = 500;

type Step = 0 | 1 | 2;

/* ────────────────────────────────────────────────────────────────────────────
   The browser's own clock

   Read the same way the region provider reads the region cookie: as an
   external store with an explicit server snapshot. A lazy useState initialiser
   would produce different HTML on the server and in the browser, and setting
   it from an effect would be a cascading render. There is nothing to
   subscribe to, because a device does not change time zone mid-session.
   ──────────────────────────────────────────────────────────────────────────── */

function subscribeToNothing(): () => void {
  return () => {};
}

/** Returns a plain string so React's Object.is comparison is a value one. */
function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "";
  } catch {
    /* A browser that will not say keeps the region's default. */
    return "";
  }
}

/** What the server rendered: nothing, because the server cannot know. */
function noTimezone(): string {
  return "";
}

export type CheckoutFlowProps = {
  gigId: string;
  gigTitle: string;
  subject: string;
  durationMinutes: number;
  /** Rendered on the server for the reader's region, for example "NZ$65". */
  priceLabel: string;
  teacherName: string;
  teacherTimezone: string;
  /** The region's default zone, used until the browser reports its own. */
  fallbackTimezone: string;
};

export function CheckoutFlow({
  gigId,
  gigTitle,
  subject,
  durationMinutes,
  priceLabel,
  teacherName,
  teacherTimezone,
  fallbackTimezone,
}: CheckoutFlowProps) {
  const [step, setStep] = useState<Step>(0);

  const reportedZone = useSyncExternalStore(subscribeToNothing, browserTimezone, noTimezone);
  const [chosenZone, setChosenZone] = useState<string | null>(null);
  const timezone =
    chosenZone ?? (reportedZone && isValidTimezone(reportedZone) ? reportedZone : fallbackTimezone);

  const [days, setDays] = useState<Record<string, Slot[]>>({});
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [loadingSlots, setLoadingSlots] = useState(true);
  const [slotsError, setSlotsError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [dayKey, setDayKey] = useState<string | null>(null);
  const [startISO, setStartISO] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const [intent, setIntent] = useState<CheckoutIntentResponse | null>(null);
  const [starting, setStarting] = useState(false);
  const [intentError, setIntentError] = useState<string | null>(null);
  const [holdExpired, setHoldExpired] = useState(false);

  /* ── The grid ────────────────────────────────────────────────────────── */

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setLoadingSlots(true);
      setSlotsError(null);

      try {
        const response = await fetch(
          `/api/gigs/${encodeURIComponent(gigId)}/availability?timezone=${encodeURIComponent(timezone)}`,
          { cache: "no-store", signal: controller.signal },
        );

        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as CheckoutErrorResponse | null;
          if (controller.signal.aborted) return;
          setDays({});
          setCounts({});
          setSlotsError(
            body?.message ?? "We could not load this teacher's calendar. Please try again shortly.",
          );
          return;
        }

        const body = (await response.json()) as AvailabilityResponse;
        if (controller.signal.aborted) return;

        setDays(body.days);
        setCounts(body.counts);
      } catch {
        if (controller.signal.aborted) return;
        setSlotsError("We could not reach the calendar. Please check your connection and retry.");
      } finally {
        if (!controller.signal.aborted) setLoadingSlots(false);
      }
    }

    void load();

    /* Hydration renders once with the region's default zone and once more with
       the browser's, so the first request is usually aborted a few
       milliseconds after it starts. That is the cost of not guessing the zone
       during render, and it is cheaper than a hydration mismatch. */
    return () => controller.abort();
  }, [gigId, timezone, reloadKey]);

  /*
   * The selection, reconciled with whatever grid is currently loaded.
   *
   * Derived during render rather than corrected from an effect. A grid
   * re-fetched a minute later can be missing the time the reader had chosen,
   * because somebody else started a checkout on it, and a stale selection
   * would send them to a refusal at the payment step. Deriving means the two
   * can never disagree, not even for one render.
   */
  const availableDays = useMemo(() => Object.keys(days), [days]);

  const selectedDay =
    dayKey && (days[dayKey]?.length ?? 0) > 0 ? dayKey : (availableDays[0] ?? null);

  const selectedSlot: Slot | null = useMemo(() => {
    if (!startISO) return null;
    for (const key of availableDays) {
      const found = (days[key] ?? []).find((slot) => slot.start === startISO);
      if (found) return found;
    }
    return null;
  }, [availableDays, days, startISO]);

  const onSelectDay = useCallback((key: string) => {
    setDayKey(key);
    setStartISO(null);
  }, []);

  const onTimezoneChange = useCallback((next: string) => {
    /* A new zone regroups every slot onto different calendar days, so the old
       day key and the old choice mean nothing under it. */
    setChosenZone(next);
    setDayKey(null);
    setStartISO(null);
  }, []);

  const retrySlots = useCallback(() => setReloadKey((key) => key + 1), []);

  const onHoldExpired = useCallback(() => setHoldExpired(true), []);

  /* ── The intent ──────────────────────────────────────────────────────── */

  async function startPayment() {
    if (!selectedSlot || starting) return;

    setStarting(true);
    setIntentError(null);
    setHoldExpired(false);

    try {
      const response = await fetch("/api/checkout/intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gigId,
          startISO: selectedSlot.start,
          timezone,
          note: note.trim() || undefined,
        }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as CheckoutErrorResponse | null;
        setIntentError(
          body?.message ?? "We could not start your checkout. Nothing has been charged.",
        );

        /* A slot that has gone is not something the reader can fix on this
           step, so they are taken back to the grid with a fresh copy of it. */
        if (body?.error === "slot_taken" || body?.error === "slot_unavailable") {
          setStartISO(null);
          setStep(0);
          retrySlots();
        }

        return;
      }

      const body = (await response.json()) as CheckoutIntentResponse;
      setIntent(body);
      setStep(2);
    } catch {
      setIntentError(
        "We could not reach the server. Nothing has been charged, so please try again.",
      );
    } finally {
      setStarting(false);
    }
  }

  function pickAnotherTime() {
    setIntent(null);
    setHoldExpired(false);
    setStartISO(null);
    setStep(0);
    retrySlots();
  }

  /* ── Render ──────────────────────────────────────────────────────────── */

  const summaryStart = intent?.startsAt ?? selectedSlot?.start ?? null;
  const summaryEnd = intent?.endsAt ?? selectedSlot?.end ?? null;

  return (
    <div>
      <Stepper current={step} steps={CHECKOUT_STEPS} />

      <div className="mt-10 grid gap-8 xl:grid-cols-[minmax(0,1fr)_360px] xl:gap-10">
        <div className="min-w-0">
          {step === 0 ? (
            <section aria-labelledby="checkout-step-time">
              <StepHeading
                id="checkout-step-time"
                title="Pick a time"
                copy="Every time here is shown on your own clock. Choose a day, then a start time that suits you."
              />

              <div className="mt-6">
                <SlotPicker
                  days={days}
                  counts={counts}
                  loading={loadingSlots}
                  error={slotsError}
                  timezone={timezone}
                  onTimezoneChange={onTimezoneChange}
                  selectedDay={selectedDay}
                  onSelectDay={onSelectDay}
                  selectedStart={selectedSlot?.start ?? null}
                  onSelectStart={setStartISO}
                  teacherName={teacherName}
                />
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Button type="button" onClick={() => setStep(1)} disabled={!selectedSlot}>
                  Continue <Arrow />
                </Button>
                {slotsError ? (
                  <Button type="button" variant="outline" onClick={retrySlots}>
                    Try again
                  </Button>
                ) : null}
              </div>
            </section>
          ) : null}

          {step === 1 ? (
            <section aria-labelledby="checkout-step-details">
              <StepHeading
                id="checkout-step-details"
                title="Anything your teacher should know?"
                copy="Optional, and it goes only to your teacher. A topic you are stuck on, an exam date, or the textbook you are working from all help them prepare."
              />

              <Panel className="mt-6">
                <Field
                  label="A note for your teacher"
                  htmlFor="checkout-note"
                  hint={`Optional. ${NOTE_MAX_LENGTH - note.length} characters left.`}
                >
                  <TextArea
                    id="checkout-note"
                    rows={5}
                    maxLength={NOTE_MAX_LENGTH}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="I am sitting NCEA Level 2 Accounting in November and I keep losing marks on depreciation."
                  />
                </Field>
              </Panel>

              {intentError ? (
                <div className="mt-6">
                  <FormNotice>{intentError}</FormNotice>
                </div>
              ) : null}

              <div className="mt-6">
                <Notice tone="info" icon={Clock3} title="What happens next">
                  <p>
                    Your time is held for a few minutes while you pay. You can cancel or reschedule
                    for free up to 24 hours before the lesson starts, and a receipt is emailed as
                    soon as the payment clears.
                  </p>
                </Notice>
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Button type="button" onClick={startPayment} disabled={starting || !selectedSlot}>
                  {starting ? "Holding your time" : "Continue to payment"} <Arrow />
                </Button>
                <BackButton onClick={() => setStep(0)}>Change the time</BackButton>
              </div>
            </section>
          ) : null}

          {step === 2 && intent ? (
            <section aria-labelledby="checkout-step-payment">
              <StepHeading
                id="checkout-step-payment"
                title="Pay for your lesson"
                copy={`${intent.amountLabel} for ${durationMinutes} minutes with ${teacherName}.`}
              />

              {holdExpired ? (
                <div className="mt-6">
                  <Notice tone="warn" icon={Clock3} title="Your time was let go">
                    <p>
                      This checkout was open for a while, so the slot has been released for other
                      students. Nothing has been charged. Picking a time again takes a moment.
                    </p>
                    <div className="mt-4">
                      <Button type="button" size="sm" onClick={pickAnotherTime}>
                        Pick another time
                      </Button>
                    </div>
                  </Notice>
                </div>
              ) : (
                <Panel className="mt-6">
                  <PaymentPanel intent={intent} />
                </Panel>
              )}

              <div className="mt-8">
                <BackButton onClick={() => setStep(1)}>Back</BackButton>
              </div>
            </section>
          ) : null}
        </div>

        {/* pin-tall carries its own min-width and min-height media query, so
            it simply does nothing on a phone or a short laptop. */}
        <aside className="pin-tall grid content-start gap-6">
          <OrderSummary
            teacherName={teacherName}
            gigTitle={gigTitle}
            subject={subject}
            durationMinutes={durationMinutes}
            priceLabel={intent?.amountLabel ?? priceLabel}
            timezone={intent?.timezone ?? timezone}
            startISO={summaryStart}
            endISO={summaryEnd}
            footer={
              intent ? (
                <div>
                  <p className="text-[0.8rem] text-ink-400">Reference</p>
                  <p className="mt-1 font-mono text-[0.9rem] text-ink-900">{intent.reference}</p>
                  <div className="mt-4">
                    {/* Keyed so a fresh reservation restarts the clock rather
                        than inheriting the last one's remaining seconds. */}
                    <HoldCountdown
                      key={intent.expiresAt}
                      expiresAt={intent.expiresAt}
                      onExpired={onHoldExpired}
                    />
                  </div>
                </div>
              ) : (
                <p className="text-[0.85rem] leading-relaxed text-ink-500">
                  {teacherName} teaches in {formatZoneCaption(teacherTimezone)}. You will both see
                  the same lesson on your own clock.
                </p>
              )
            }
          />

          {summaryStart && summaryEnd ? (
            <p className="px-1 text-[0.8rem] leading-relaxed text-ink-400">
              That is {formatDayLabel(summaryStart, teacherTimezone)},{" "}
              {formatTimeRange(summaryStart, summaryEnd, teacherTimezone)} where {teacherName} is.
            </p>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

/* ── Small pieces, local to this flow ─────────────────────────────────── */

function StepHeading({ id, title, copy }: { id: string; title: string; copy: string }) {
  return (
    <div>
      <h2 id={id} className="text-[clamp(1.35rem,2.4vw,1.75rem)]">
        {title}
      </h2>
      <p className="mt-3 max-w-2xl text-[0.9375rem] leading-relaxed text-ink-500">{copy}</p>
    </div>
  );
}

function BackButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <Button type="button" variant="ghost" onClick={onClick}>
      <ArrowLeft className="size-4" />
      {children}
    </Button>
  );
}

/**
 * How long the slot stays held.
 *
 * A reservation the reader cannot see is one they will lose without knowing
 * why. It counts down and then tells the parent, which swaps the payment form
 * for a way back to the grid.
 *
 * The server remains the authority. A payment that lands on a lapsed
 * reservation nobody else has taken over is still fulfilled, so this is a
 * prompt to hurry, never a verdict on what happened.
 */
function HoldCountdown({ expiresAt, onExpired }: { expiresAt: string; onExpired: () => void }) {
  const [remaining, setRemaining] = useState(() => remainingMs(expiresAt));
  /* onExpired swaps the whole panel, so it must fire once and not once a
     second for as long as the reader sits there. */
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
    return <p className="text-[0.85rem] text-ink-500">This time has been let go.</p>;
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

/**
 * The right form for the provider the SERVER chose, plus PayPal beside it.
 *
 * The provider is frozen onto the reservation at intent time and read back
 * here; the browser never picks one. Every payload except `paypal` is
 * mutually exclusive with the others, and `provider` is what says which,
 * never the presence of a payload: a genuinely free lesson comes back as
 * `manual` carrying the simulated payload, because it confirms through the
 * same endpoint and needs the same single button.
 *
 * `paypal` is different on purpose: it rides ALONGSIDE `stripe` rather than
 * replacing it, so a student sees the card form and a PayPal button for the
 * very same hold, and pays with whichever they reach for. It is absent
 * entirely, and nothing below renders for it, whenever the region is `lk` or
 * the PayPal env vars are unset, which keeps this screen looking and
 * behaving exactly as it did before PayPal existed for anyone who has not
 * configured it.
 */
function PaymentPanel({ intent }: { intent: CheckoutIntentResponse }) {
  if (intent.provider === "stripe" && intent.stripe) {
    return (
      <div>
        <StripePayment
          payload={intent.stripe}
          reference={intent.reference}
          amountLabel={intent.amountLabel}
        />
        {intent.paypal ? (
          <PayPalPayment
            payload={intent.paypal}
            reference={intent.reference}
            amountLabel={intent.amountLabel}
          />
        ) : null}
      </div>
    );
  }

  if (intent.provider === "payhere" && intent.payhere) {
    return (
      <PayHerePayment
        payload={intent.payhere}
        reference={intent.reference}
        amountLabel={intent.amountLabel}
      />
    );
  }

  if ((intent.provider === "simulated" || intent.provider === "manual") && intent.simulated) {
    return (
      <SimulatedPayment
        payload={intent.simulated}
        reference={intent.reference}
        amountLabel={intent.amountLabel}
        free={intent.provider === "manual"}
      />
    );
  }

  /* Not reachable through a healthy server, and worth saying plainly rather
     than rendering an empty card if it ever is. */
  return (
    <Notice tone="warn" title="Payment is not available">
      <p>
        We could not set up a way to pay for this lesson. Nothing has been charged. Please try again
        in a few minutes, and get in touch if it keeps happening.
      </p>
    </Notice>
  );
}
