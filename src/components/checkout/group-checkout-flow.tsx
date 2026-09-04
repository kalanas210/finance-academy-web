"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { ArrowLeft, CalendarClock, Clock3 } from "lucide-react";
import { FormNotice } from "@/components/auth/auth-card";
import { Field, TextArea } from "@/components/booking/fields";
import { Stepper } from "@/components/booking/stepper";
import { Arrow, Button } from "@/components/ui/button";
import { Empty, Notice, Panel, Pill } from "@/components/ui/panel";
import type {
  CheckoutErrorResponse,
  CheckoutIntentResponse,
  GroupOccurrenceSummary,
  GroupOccurrencesResponse,
} from "@/lib/booking/api-types";
import { isValidTimezone } from "@/lib/booking/timezones";
import { cn } from "@/lib/utils";
import { OrderSummary, formatDayLabel, formatTimeRange, formatZoneCaption } from "./order-summary";
import { PayHerePayment } from "./payhere-payment";
import { PayPalPayment } from "./paypal-payment";
import { SimulatedPayment } from "./simulated-payment";
import { StripePayment } from "./stripe-payment";

/**
 * Booking one seat of a group class: pick a scheduled time, say hello, pay.
 *
 * Originally the group-seat sibling of `CheckoutFlow`, the one-to-one
 * component this deliberately duplicated rather than shared, on the
 * reasoning that the two pick different things (a scheduled occurrence here,
 * a freshly generated slot there) while everything downstream of the choice,
 * the note, the payment step, the hold countdown, was close enough to
 * identical that duplicating it was cheaper and safer for a one-shot parallel
 * build than threading a "which kind of thing am I picking" parameter through
 * one shared component. `CheckoutFlow` itself is gone as of S9 (one-to-one
 * booking moved to `/courses`, see `src/lib/booking/order-checkout.ts`), so
 * this is now the only survivor of that pair, still posting to
 * `POST /api/checkout/intent` and reading the same `CheckoutIntentResponse`.
 *
 * It does not decide what anything costs, what is bookable, or write a
 * booking; that discipline lives in `startGroupCheckout`
 * (`src/lib/booking/group-checkout.ts`), not in this component.
 */

const NOTE_MAX_LENGTH = 500;
const GROUP_CHECKOUT_STEPS = ["Class", "Your details", "Payment"] as const;

type Step = 0 | 1 | 2;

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

function noTimezone(): string {
  return "";
}

export type GroupCheckoutFlowProps = {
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

export function GroupCheckoutFlow({
  gigId,
  gigTitle,
  subject,
  durationMinutes,
  priceLabel,
  teacherName,
  teacherTimezone,
  fallbackTimezone,
}: GroupCheckoutFlowProps) {
  const [step, setStep] = useState<Step>(0);

  const reportedZone = useSyncExternalStore(subscribeToNothing, browserTimezone, noTimezone);
  const timezone = reportedZone && isValidTimezone(reportedZone) ? reportedZone : fallbackTimezone;

  const [occurrences, setOccurrences] = useState<GroupOccurrenceSummary[]>([]);
  const [loadingOccurrences, setLoadingOccurrences] = useState(true);
  const [occurrencesError, setOccurrencesError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [note, setNote] = useState("");

  const [intent, setIntent] = useState<CheckoutIntentResponse | null>(null);
  const [starting, setStarting] = useState(false);
  const [intentError, setIntentError] = useState<string | null>(null);
  const [holdExpired, setHoldExpired] = useState(false);

  /* ── The schedule ────────────────────────────────────────────────────── */

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      setLoadingOccurrences(true);
      setOccurrencesError(null);

      try {
        const response = await fetch(`/api/gigs/${encodeURIComponent(gigId)}/occurrences`, {
          cache: "no-store",
          signal: controller.signal,
        });

        if (!response.ok) {
          const body = (await response.json().catch(() => null)) as CheckoutErrorResponse | null;
          if (controller.signal.aborted) return;
          setOccurrences([]);
          setOccurrencesError(
            body?.message ?? "We could not load this class's schedule. Please try again shortly.",
          );
          return;
        }

        const body = (await response.json()) as GroupOccurrencesResponse;
        if (controller.signal.aborted) return;
        setOccurrences(body.occurrences);
      } catch {
        if (controller.signal.aborted) return;
        setOccurrencesError("We could not reach the server. Please check your connection and retry.");
      } finally {
        if (!controller.signal.aborted) setLoadingOccurrences(false);
      }
    }

    void load();
    return () => controller.abort();
  }, [gigId, reloadKey]);

  const selected = useMemo(
    () => occurrences.find((occurrence) => occurrence.lessonSessionId === selectedId) ?? null,
    [occurrences, selectedId],
  );

  const retryOccurrences = useCallback(() => setReloadKey((key) => key + 1), []);
  const onHoldExpired = useCallback(() => setHoldExpired(true), []);

  /* ── The intent ──────────────────────────────────────────────────────── */

  async function startPayment() {
    if (!selected || starting) return;

    setStarting(true);
    setIntentError(null);
    setHoldExpired(false);

    try {
      const response = await fetch("/api/checkout/intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gigId,
          lessonSessionId: selected.lessonSessionId,
          timezone,
          note: note.trim() || undefined,
        }),
      });

      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as CheckoutErrorResponse | null;
        setIntentError(
          body?.message ?? "We could not start your checkout. Nothing has been charged.",
        );

        /* A seat that has gone, or a class that is now full, is not something
           the reader can fix on this step, so they are taken back to the
           schedule with a fresh copy of it. */
        if (body?.error === "slot_taken" || body?.error === "gig_unavailable") {
          setSelectedId(null);
          setStep(0);
          retryOccurrences();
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

  function pickAnotherClass() {
    setIntent(null);
    setHoldExpired(false);
    setSelectedId(null);
    setStep(0);
    retryOccurrences();
  }

  /* ── Render ──────────────────────────────────────────────────────────── */

  const summaryStart = intent?.startsAt ?? selected?.startsAt ?? null;
  const summaryEnd = intent?.endsAt ?? selected?.endsAt ?? null;

  return (
    <div>
      <Stepper current={step} steps={GROUP_CHECKOUT_STEPS} />

      <div className="mt-10 grid gap-8 xl:grid-cols-[minmax(0,1fr)_360px] xl:gap-10">
        <div className="min-w-0">
          {step === 0 ? (
            <section aria-labelledby="group-checkout-step-class">
              <StepHeading
                id="group-checkout-step-class"
                title="Pick a class time"
                copy={`Every time here is shown on your own clock. ${teacherName} schedules these classes ahead of time, so choose one with room left.`}
              />

              <div className="mt-6">
                {loadingOccurrences ? (
                  <p className="text-[0.9rem] text-ink-500">Loading the schedule...</p>
                ) : occurrencesError ? (
                  <Notice tone="warn" title="We could not load the schedule">
                    <p>{occurrencesError}</p>
                    <div className="mt-4">
                      <Button type="button" size="sm" onClick={retryOccurrences}>
                        Try again
                      </Button>
                    </div>
                  </Notice>
                ) : occurrences.length === 0 ? (
                  <Empty>
                    Nothing is scheduled yet. Check back soon, or get in touch to ask when{" "}
                    {teacherName} next runs this class.
                  </Empty>
                ) : (
                  <ul className="grid gap-3">
                    {occurrences.map((occurrence) => {
                      const isSelected = occurrence.lessonSessionId === selectedId;
                      return (
                        <li key={occurrence.lessonSessionId}>
                          <button
                            type="button"
                            disabled={occurrence.full}
                            onClick={() => setSelectedId(occurrence.lessonSessionId)}
                            aria-pressed={isSelected}
                            className={cn(
                              "w-full rounded-2xl border p-5 text-left transition-colors duration-200",
                              occurrence.full
                                ? "cursor-not-allowed border-line bg-canvas-2 opacity-60"
                                : isSelected
                                  ? "border-brand-500 bg-brand-50"
                                  : "border-line bg-white hover:border-brand-300",
                            )}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-start gap-3">
                                <CalendarClock className="mt-0.5 size-4 shrink-0 text-brand-600" />
                                <div>
                                  <p className="font-semibold text-ink-900">
                                    {formatDayLabel(occurrence.startsAt, timezone)}
                                  </p>
                                  <p className="mt-1 text-[0.85rem] text-ink-500">
                                    {formatTimeRange(occurrence.startsAt, occurrence.endsAt, timezone)}
                                  </p>
                                  <p className="mt-1 text-[0.78rem] text-ink-400">
                                    {formatZoneCaption(timezone)}
                                  </p>
                                </div>
                              </div>
                              <Pill
                                tone={
                                  occurrence.full
                                    ? "muted"
                                    : occurrence.seatsRemaining <= 3
                                      ? "warn"
                                      : "ok"
                                }
                              >
                                {occurrence.full
                                  ? "Full"
                                  : occurrence.seatsRemaining === 1
                                    ? "1 seat left"
                                    : `${occurrence.seatsRemaining} seats left`}
                              </Pill>
                            </div>
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Button type="button" onClick={() => setStep(1)} disabled={!selected}>
                  Continue <Arrow />
                </Button>
                {occurrencesError ? (
                  <Button type="button" variant="outline" onClick={retryOccurrences}>
                    Try again
                  </Button>
                ) : null}
              </div>
            </section>
          ) : null}

          {step === 1 ? (
            <section aria-labelledby="group-checkout-step-details">
              <StepHeading
                id="group-checkout-step-details"
                title="Anything your teacher should know?"
                copy="Optional, and it goes only to your teacher. A topic you are stuck on, or how you found this class, both help them prepare."
              />

              <Panel className="mt-6">
                <Field
                  label="A note for your teacher"
                  htmlFor="group-checkout-note"
                  hint={`Optional. ${NOTE_MAX_LENGTH - note.length} characters left.`}
                >
                  <TextArea
                    id="group-checkout-note"
                    rows={5}
                    maxLength={NOTE_MAX_LENGTH}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                    placeholder="This is my first group class and I am a little behind on the topic."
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
                    Your seat is held for a few minutes while you pay. You can cancel or
                    reschedule for free up to 24 hours before the class starts, and a receipt is
                    emailed as soon as the payment clears.
                  </p>
                </Notice>
              </div>

              <div className="mt-8 flex flex-wrap items-center gap-3">
                <Button type="button" onClick={startPayment} disabled={starting || !selected}>
                  {starting ? "Holding your seat" : "Continue to payment"} <Arrow />
                </Button>
                <BackButton onClick={() => setStep(0)}>Change the class</BackButton>
              </div>
            </section>
          ) : null}

          {step === 2 && intent ? (
            <section aria-labelledby="group-checkout-step-payment">
              <StepHeading
                id="group-checkout-step-payment"
                title="Pay for your seat"
                copy={`${intent.amountLabel} for ${durationMinutes} minutes with ${teacherName}.`}
              />

              {holdExpired ? (
                <div className="mt-6">
                  <Notice tone="warn" icon={Clock3} title="Your seat was let go">
                    <p>
                      This checkout was open for a while, so the seat has been released for other
                      students. Nothing has been charged. Picking a class again takes a moment.
                    </p>
                    <div className="mt-4">
                      <Button type="button" size="sm" onClick={pickAnotherClass}>
                        Pick another class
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

        <aside className="pin-tall grid content-start gap-6">
          <OrderSummary
            title="This class"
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
                  the same class on your own clock.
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
 * How long the seat stays held. Originally a copy of the retired
 * `CheckoutFlow`'s own `HoldCountdown`, timing the same 15-minute hold TTL;
 * neither was ever the authority on when it actually expires, the server is.
 */
function HoldCountdown({ expiresAt, onExpired }: { expiresAt: string; onExpired: () => void }) {
  const [remaining, setRemaining] = useState(() => remainingMs(expiresAt));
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
    return <p className="text-[0.85rem] text-ink-500">This seat has been let go.</p>;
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
 * The right form for the provider the SERVER chose. Originally a copy of the
 * retired `CheckoutFlow`'s own `PaymentPanel`, which was never exported for
 * other pages to reuse, so it was duplicated here rather than editing that
 * file.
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

  return (
    <Notice tone="warn" title="Payment is not available">
      <p>
        We could not set up a way to pay for this class. Nothing has been charged. Please try
        again in a few minutes, and get in touch if it keeps happening.
      </p>
    </Notice>
  );
}
