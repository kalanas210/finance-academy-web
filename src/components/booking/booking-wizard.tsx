"use client";

import Script from "next/script";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { format, parseISO } from "date-fns";
import { toZonedTime } from "date-fns-tz";
import {
  AlertCircle,
  ArrowLeft,
  CalendarDays,
  CheckCircle2,
  Clock3,
  CreditCard,
  Globe,
  Loader2,
  Lock,
  Sparkles,
  Sunrise,
  Sun,
  Sunset,
} from "lucide-react";
import { discoveryCall, packageGroups, packages, type CoachingPackage } from "@/lib/packages";
import { timezoneOptions } from "@/lib/availability";
import type { BookingResult, BookingRequest } from "@/lib/booking-types";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Arrow, Button } from "@/components/ui/button";
import { PackageCard } from "@/components/packages/package-card";
import { BookingCalendar } from "./calendar";
import { Stepper, STEPS } from "./stepper";
import { Field, Select, TextArea, TextInput } from "./fields";
import { Confirmation } from "./confirmation";

type Slot = { start: string; label: string; period: "Morning" | "Afternoon" | "Evening" };
type Availability = { days: Record<string, Slot[]>; source: string };

type Student = {
  name: string;
  email: string;
  phone: string;
  country: string;
  subject: string;
  notes: string;
  consent: boolean;
};

const SUBJECTS = [
  "School Accounting / Commerce (NCEA · HSC · VCE)",
  "School Economics / Business Studies",
  "CIMA Certificate Level",
  "CIMA Operational Level",
  "CIMA Management Level",
  "CIMA Strategic Level",
  "CIMA Case Study",
  "Financial Accounting",
  "Management Accounting",
  "Corporate / Business Finance",
  "Economics",
  "Auditing",
  "Business Statistics",
  "Business Strategy",
  "Assignment / Research Guidance",
  "Career Mentoring",
  "Other (I will explain in the notes)",
];

const COUNTRIES = ["New Zealand", "Australia", "Sri Lanka", "United Kingdom", "UAE", "Other"];

const PERIOD_ICON = { Morning: Sunrise, Afternoon: Sun, Evening: Sunset } as const;

/** The free discovery call is offered alongside the paid packages. */
const discoveryPackage: CoachingPackage = {
  id: discoveryCall.id,
  name: discoveryCall.name,
  group: "focus",
  hours: null,
  sessionMinutes: discoveryCall.sessionMinutes,
  priceLKR: 0,
  prices: discoveryCall.prices,
  summary: discoveryCall.summary,
  includes: [],
  badge: "Free",
};

export function BookingWizard() {
  const [step, setStep] = useState(0);
  const [packageId, setPackageId] = useState<string | null>(null);
  const [timezone, setTimezone] = useState<string>(timezoneOptions[0].id);
  const [dayKey, setDayKey] = useState<string | null>(null);
  const [slotISO, setSlotISO] = useState<string | null>(null);
  const [student, setStudent] = useState<Student>({
    name: "",
    email: "",
    phone: "",
    country: "New Zealand",
    subject: "",
    notes: "",
    consent: false,
  });
  const [errors, setErrors] = useState<Partial<Record<keyof Student, string>>>({});
  const [availability, setAvailability] = useState<Availability | null>(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [paying, setPaying] = useState(false);
  const [payError, setPayError] = useState<string | null>(null);
  const [result, setResult] = useState<BookingResult | null>(null);
  const topRef = useRef<HTMLDivElement>(null);

  const pkg = useMemo(
    () =>
      packageId === discoveryPackage.id
        ? discoveryPackage
        : (packages.find((p) => p.id === packageId) ?? null),
    [packageId],
  );

  /* Guess the student's time zone once. This has to happen on the client, doing
     it during render would read the server's zone and break hydration. */
  useEffect(() => {
    queueMicrotask(() => {
      const detected = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (timezoneOptions.some((t) => t.id === detected)) setTimezone(detected);
    });
  }, []);

  /* Availability depends on session length and time zone. */
  useEffect(() => {
    if (!pkg) return;
    let cancelled = false;

    const load = async () => {
      setLoadingSlots(true);
      try {
        const res = await fetch(
          `/api/availability?duration=${pkg.sessionMinutes}&timezone=${encodeURIComponent(timezone)}`,
        );
        const data: Availability = await res.json();
        if (cancelled) return;
        setAvailability(data);
        setDayKey(null);
        setSlotISO(null);
      } catch {
        if (!cancelled) setAvailability({ days: {}, source: "error" });
      } finally {
        if (!cancelled) setLoadingSlots(false);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [pkg, timezone]);

  const dayCounts = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [key, slots] of Object.entries(availability?.days ?? {})) out[key] = slots.length;
    return out;
  }, [availability]);

  const nextAvailable = useMemo(() => {
    const keys = Object.keys(dayCounts).sort();
    return keys[0] ?? null;
  }, [dayCounts]);

  const grouped = useMemo(() => {
    const daySlots = dayKey ? (availability?.days[dayKey] ?? []) : [];
    const map: Record<string, Slot[]> = { Morning: [], Afternoon: [], Evening: [] };
    for (const s of daySlots) map[s.period].push(s);
    return Object.entries(map).filter(([, list]) => list.length > 0);
  }, [dayKey, availability]);

  const goTo = useCallback((next: number) => {
    setStep(next);
    requestAnimationFrame(() =>
      topRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }),
    );
  }, []);

  function validateDetails() {
    const next: Partial<Record<keyof Student, string>> = {};
    if (!student.name.trim()) next.name = "Please enter your full name.";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(student.email))
      next.email = "Please enter a valid email address.";
    if (student.phone.replace(/\D/g, "").length < 7)
      next.phone = "Please enter a contact number we can reach you on.";
    if (!student.subject) next.subject = "Let me know what we will be working on.";
    if (!student.consent) next.consent = "Please confirm before continuing.";
    setErrors(next);
    return Object.keys(next).length === 0;
  }

  /* Minted on the first payment attempt and reused on retries, so a dismissed
     PayHere window does not produce a second order id. */
  const orderIdRef = useRef<string | null>(null);
  const getOrderId = () => {
    orderIdRef.current ??= `LL-${Date.now().toString(36).toUpperCase().slice(-6)}`;
    return orderIdRef.current;
  };

  const confirmBooking = useCallback(
    async (payment: BookingRequest["payment"]) => {
      if (!pkg || !slotISO) return;
      const payload: BookingRequest = {
        packageId: pkg.id,
        packageName: pkg.name,
        durationMinutes: pkg.sessionMinutes,
        priceLKR: pkg.priceLKR,
        startISO: slotISO,
        timezone,
        student: {
          name: student.name.trim(),
          email: student.email.trim(),
          phone: student.phone.trim(),
          country: student.country,
          subject: student.subject,
          notes: student.notes.trim(),
        },
        payment,
      };

      const res = await fetch("/api/booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? "Booking failed");
      setResult(data as BookingResult);
      goTo(5);
    },
    [pkg, slotISO, timezone, student, goTo],
  );

  async function handlePay() {
    if (!pkg) return;
    setPayError(null);
    setPaying(true);

    try {
      if (pkg.priceLKR === 0) {
        await confirmBooking({ orderId: getOrderId(), paymentId: "FREE", status: "FREE" });
        return;
      }

      const res = await fetch("/api/payhere/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ orderId: getOrderId(), amount: pkg.priceLKR, currency: "LKR" }),
      });
      const config = await res.json();

      if (!config.configured || !window.payhere) {
        // No merchant keys (or the SDK is blocked), run the sandbox simulation
        // so the flow is still demonstrable end to end.
        await new Promise((r) => setTimeout(r, 1100));
        await confirmBooking({
          orderId: getOrderId(),
          paymentId: `SANDBOX-${getOrderId()}`,
          status: "DEMO",
        });
        return;
      }

      const [firstName, ...rest] = student.name.trim().split(" ");
      window.payhere.onCompleted = (completedOrderId) => {
        confirmBooking({
          orderId: completedOrderId,
          paymentId: completedOrderId,
          status: "PAID",
        }).catch((e) => setPayError(e instanceof Error ? e.message : "Booking failed"));
      };
      window.payhere.onDismissed = () => setPaying(false);
      window.payhere.onError = (message) => {
        setPayError(message || "Payment could not be completed.");
        setPaying(false);
      };

      window.payhere.startPayment({
        sandbox: config.sandbox,
        merchant_id: config.merchantId,
        return_url: undefined,
        cancel_url: undefined,
        notify_url: `${window.location.origin}/api/payhere/notify`,
        order_id: config.orderId,
        items: pkg.name,
        amount: config.amount,
        currency: config.currency,
        hash: config.hash,
        first_name: firstName || student.name,
        last_name: rest.join(" ") || "-",
        email: student.email,
        phone: student.phone,
        address: "-",
        city: student.country,
        country: student.country,
      });
    } catch (error) {
      setPayError(error instanceof Error ? error.message : "Something went wrong.");
    } finally {
      if (pkg.priceLKR === 0) setPaying(false);
    }
  }

  const canContinue = [
    Boolean(pkg),
    Boolean(dayKey),
    Boolean(slotISO),
    true,
    true,
    true,
  ][step];

  const goNext = () => {
    if (step === 3 && !validateDetails()) return;
    goTo(step + 1);
  };

  const navControls =
    step < 4 ? (
      <div className="flex flex-col gap-3">
        <Button size="lg" disabled={!canContinue} onClick={goNext} className="w-full">
          Continue to {STEPS[step + 1]} <Arrow />
        </Button>
        {step > 0 ? (
          <button
            type="button"
            onClick={() => goTo(step - 1)}
            className="inline-flex items-center justify-center gap-2 text-[0.875rem] font-semibold text-ink-500 transition-colors hover:text-ink-900"
          >
            <ArrowLeft className="size-4" /> Back
          </button>
        ) : null}
      </div>
    ) : step === 4 ? (
      <button
        type="button"
        onClick={() => goTo(3)}
        className="inline-flex items-center justify-center gap-2 text-[0.875rem] font-semibold text-ink-500 transition-colors hover:text-ink-900"
      >
        <ArrowLeft className="size-4" /> Back to your details
      </button>
    ) : null;

  return (
    <div ref={topRef} className="scroll-mt-28">
      <Script src="https://www.payhere.lk/lib/payhere.js" strategy="lazyOnload" />

      <Stepper current={step} />

      {/* The summary rail only splits off at xl. Below that there is not
          enough width left over for the date step's own two-column layout. */}
      <div
        className={cn(
          "mt-10 grid gap-8",
          step < 5 && "xl:grid-cols-[minmax(0,1fr)_336px] xl:gap-10",
        )}
      >
        <div className="min-w-0">
          <AnimatePresence mode="wait">
            <motion.div
              key={step}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -12 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
            >
              {/* ── 1. Package ─────────────────────────────── */}
              {step === 0 ? (
                <section aria-labelledby="step-package">
                  <StepHeading
                    id="step-package"
                    title="Choose your package"
                    copy="Not sure yet? Start with the free discovery session, we will work out the right plan together."
                  />

                  <button
                    type="button"
                    onClick={() => setPackageId(discoveryPackage.id)}
                    aria-pressed={packageId === discoveryPackage.id}
                    className={cn(
                      "group mt-6 flex w-full items-center gap-5 rounded-2xl border p-5 text-left transition-all duration-400 sm:p-6",
                      packageId === discoveryPackage.id
                        ? "border-accent-400 bg-accent-50 shadow-[0_0_0_3px_var(--color-accent-100)]"
                        : "border-line bg-white hover:-translate-y-0.5 hover:border-accent-300 hover:shadow-[var(--shadow-card)]",
                    )}
                  >
                    <span className="grid size-12 shrink-0 place-items-center rounded-xl bg-pine-800 text-accent-300">
                      <Sparkles className="size-5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-center gap-2.5">
                        <span className="text-[1.15rem] text-ink-900">
                          {discoveryCall.name}
                        </span>
                        <span className="rounded-[5px] bg-accent-400 px-2.5 py-0.5 text-[0.72rem] font-bold text-pine-950">
                          Free · 30 min
                        </span>
                      </span>
                      <span className="mt-1.5 block text-[0.9rem] leading-relaxed text-ink-500">
                        {discoveryCall.summary}
                      </span>
                    </span>
                    <span
                      className={cn(
                        "hidden size-6 shrink-0 place-items-center rounded-full border-2 transition sm:grid",
                        packageId === discoveryPackage.id
                          ? "border-accent-500 bg-accent-500 text-pine-950"
                          : "border-line-strong text-transparent",
                      )}
                    >
                      <CheckCircle2 className="size-4" />
                    </span>
                  </button>

                  {packageGroups.map((group) => (
                    <div key={group.id} className="mt-10">
                      <h3 className="font-sans text-[0.95rem] font-semibold text-pine-700">
                        {group.label}
                      </h3>
                      <p className="mt-1.5 text-[0.9rem] text-ink-500">{group.copy}</p>
                      <div className="mt-5 grid gap-4 sm:grid-cols-2">
                        {packages
                          .filter((p) => p.group === group.id)
                          .map((p) => (
                            <PackageCard
                              key={p.id}
                              pkg={p}
                              selected={packageId === p.id}
                              onSelect={setPackageId}
                              /* This flow charges in rupees through PayHere
                                 until S4 reworks checkout, so the cards are
                                 pinned to match the total rather than
                                 following the reader's region and quoting a
                                 currency the payment will not be in. */
                              region="lk"
                            />
                          ))}
                      </div>
                    </div>
                  ))}
                </section>
              ) : null}

              {/* ── 2. Date ────────────────────────────────── */}
              {step === 1 ? (
                <section aria-labelledby="step-date">
                  <StepHeading
                    id="step-date"
                    title="Pick a date"
                    copy="Only days with open slots are selectable. Times are shown in the zone you choose below."
                  />

                  <div className="mt-6 flex flex-wrap items-center gap-3 rounded-2xl border border-line bg-white p-4">
                    <span className="flex items-center gap-2 text-[0.8rem] font-semibold text-ink-700">
                      <Globe className="size-4 text-brand-500" /> Your time zone
                    </span>
                    <div className="min-w-[220px] flex-1">
                      <Select
                        aria-label="Time zone"
                        value={timezone}
                        onChange={(e) => setTimezone(e.target.value)}
                      >
                        {timezoneOptions.map((tz) => (
                          <option key={tz.id} value={tz.id}>
                            {tz.label}, {tz.city}
                          </option>
                        ))}
                      </Select>
                    </div>
                  </div>

                  <div className="mt-4 grid gap-5 md:grid-cols-[minmax(0,24rem)_minmax(0,1fr)] md:items-start">
                    <BookingCalendar
                      availability={dayCounts}
                      value={dayKey}
                      loading={loadingSlots}
                      onChange={(key) => {
                        setDayKey(key);
                        setSlotISO(null);
                      }}
                    />

                    <div className="rounded-2xl border border-line bg-canvas p-5 sm:p-6">
                      <p className="text-[0.95rem] font-semibold text-pine-700">Good to know</p>
                      <ul className="mt-5 space-y-4 text-[0.875rem] leading-relaxed text-ink-600">
                        <li className="flex gap-3">
                          <Clock3 className="mt-0.5 size-4 shrink-0 text-brand-500" />
                          <span>
                            Sessions run {pkg?.sessionMinutes ?? 60} minutes. Weekday evenings and
                            Saturday daytime, in the tutor&apos;s New Zealand time.
                          </span>
                        </li>
                        <li className="flex gap-3">
                          <Globe className="mt-0.5 size-4 shrink-0 text-brand-500" />
                          <span>
                            Every time on the next screen is already converted into{" "}
                            <strong className="font-semibold text-ink-900">{timezone}</strong>.
                          </span>
                        </li>
                        <li className="flex gap-3">
                          <CalendarDays className="mt-0.5 size-4 shrink-0 text-brand-500" />
                          <span>
                            Bookings open from 12 hours ahead and up to 60 days out. Need something
                            sooner? Get in touch and we will make it work.
                          </span>
                        </li>
                      </ul>

                      {nextAvailable ? (
                        <button
                          type="button"
                          onClick={() => {
                            setDayKey(nextAvailable);
                            setSlotISO(null);
                          }}
                          className="mt-6 flex w-full items-center justify-between gap-4 rounded-xl border border-line bg-white px-4 py-3.5 text-left transition hover:border-brand-300 hover:shadow-[var(--shadow-card)]"
                        >
                          <span>
                            <span className="block text-[0.78rem] font-semibold text-ink-400">
                              Next available
                            </span>
                            <span className="mt-1 block text-[0.9rem] font-semibold text-ink-900">
                              {format(parseISO(nextAvailable), "EEEE d MMMM")}
                            </span>
                          </span>
                          <Arrow className="text-brand-600" />
                        </button>
                      ) : null}
                    </div>
                  </div>

                  {!loadingSlots && Object.keys(dayCounts).length === 0 ? (
                    <Notice tone="warn">
                      No open slots were returned for this session length. Try another package or
                      get in touch and we will find a time.
                    </Notice>
                  ) : null}
                </section>
              ) : null}

              {/* ── 3. Time ────────────────────────────────── */}
              {step === 2 ? (
                <section aria-labelledby="step-time">
                  <StepHeading
                    id="step-time"
                    title="Pick a time"
                    copy={
                      dayKey
                        ? `${format(parseISO(dayKey), "EEEE d MMMM yyyy")} · shown in ${timezone.replace("_", " ")}`
                        : undefined
                    }
                  />

                  <div className="mt-6 space-y-6">
                    {grouped.map(([period, slots]) => {
                      const Icon = PERIOD_ICON[period as keyof typeof PERIOD_ICON];
                      return (
                        <div key={period}>
                          <p className="flex items-center gap-2 text-[0.9rem] font-semibold text-ink-700">
                            <Icon className="size-4 text-accent-600" />
                            {period}
                          </p>
                          <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4">
                            {slots.map((s) => (
                              <button
                                key={s.start}
                                type="button"
                                onClick={() => setSlotISO(s.start)}
                                aria-pressed={slotISO === s.start}
                                className={cn(
                                  "h-12 rounded-xl border text-[0.9rem] font-semibold transition-all duration-200",
                                  slotISO === s.start
                                    ? "border-pine-800 bg-pine-800 text-white shadow-[var(--shadow-card)]"
                                    : "border-line bg-white text-ink-800 hover:-translate-y-0.5 hover:border-brand-400 hover:text-brand-700",
                                )}
                              >
                                {s.label}
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}

                    {grouped.length === 0 ? (
                      <Notice tone="warn">
                        That day filled up. Go back and choose another date.
                      </Notice>
                    ) : null}
                  </div>
                </section>
              ) : null}

              {/* ── 4. Details ─────────────────────────────── */}
              {step === 3 ? (
                <section aria-labelledby="step-details">
                  <StepHeading
                    id="step-details"
                    title="Your details"
                    copy="Used to send the calendar invite and the meeting link, nothing else."
                  />

                  <div className="mt-6 grid gap-5 rounded-2xl border border-line bg-white p-5 sm:grid-cols-2 sm:p-7">
                    <Field label="Full name" htmlFor="name" required error={errors.name}>
                      <TextInput
                        id="name"
                        autoComplete="name"
                        placeholder="Amaya Fernando"
                        value={student.name}
                        error={errors.name}
                        onChange={(e) => setStudent({ ...student, name: e.target.value })}
                      />
                    </Field>

                    <Field label="Email address" htmlFor="email" required error={errors.email}>
                      <TextInput
                        id="email"
                        type="email"
                        autoComplete="email"
                        placeholder="you@example.com"
                        value={student.email}
                        error={errors.email}
                        onChange={(e) => setStudent({ ...student, email: e.target.value })}
                      />
                    </Field>

                    <Field label="Phone / WhatsApp" htmlFor="phone" required error={errors.phone}>
                      <TextInput
                        id="phone"
                        type="tel"
                        autoComplete="tel"
                        placeholder="+64 21 000 0000"
                        value={student.phone}
                        error={errors.phone}
                        onChange={(e) => setStudent({ ...student, phone: e.target.value })}
                      />
                    </Field>

                    <Field label="Country" htmlFor="country">
                      <Select
                        id="country"
                        value={student.country}
                        onChange={(e) => setStudent({ ...student, country: e.target.value })}
                      >
                        {COUNTRIES.map((c) => (
                          <option key={c}>{c}</option>
                        ))}
                      </Select>
                    </Field>

                    <Field
                      className="sm:col-span-2"
                      label="What would you like to work on?"
                      htmlFor="subject"
                      required
                      error={errors.subject}
                    >
                      <Select
                        id="subject"
                        value={student.subject}
                        error={errors.subject}
                        onChange={(e) => setStudent({ ...student, subject: e.target.value })}
                      >
                        <option value="">Select a subject or focus…</option>
                        {SUBJECTS.map((s) => (
                          <option key={s}>{s}</option>
                        ))}
                      </Select>
                    </Field>

                    <Field
                      className="sm:col-span-2"
                      label="Anything else I should know?"
                      htmlFor="notes"
                      hint="Your university, exam date, topics you are stuck on, optional but helpful."
                    >
                      <TextArea
                        id="notes"
                        rows={4}
                        placeholder="I'm sitting the F2 exam in November and struggling with consolidations…"
                        value={student.notes}
                        onChange={(e) => setStudent({ ...student, notes: e.target.value })}
                      />
                    </Field>

                    <div className="sm:col-span-2">
                      <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-canvas p-4">
                        <input
                          type="checkbox"
                          checked={student.consent}
                          onChange={(e) =>
                            setStudent({ ...student, consent: e.target.checked })
                          }
                          className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand-600)]"
                        />
                        <span className="text-[0.85rem] leading-relaxed text-ink-600">
                          I agree to be contacted about this booking and understand my details are
                          used only to schedule the session.
                        </span>
                      </label>
                      {errors.consent ? (
                        <p className="mt-1.5 text-[0.78rem] font-medium text-red-600">
                          {errors.consent}
                        </p>
                      ) : null}
                    </div>
                  </div>
                </section>
              ) : null}

              {/* ── 5. Payment ─────────────────────────────── */}
              {step === 4 && pkg ? (
                <section aria-labelledby="step-payment">
                  <StepHeading
                    id="step-payment"
                    title={pkg.priceLKR === 0 ? "Confirm your session" : "Payment"}
                    copy={
                      pkg.priceLKR === 0
                        ? "The discovery session is free, confirm and your invite goes out straight away."
                        : "Card payment is handled by PayHere. Card details are entered on PayHere's secure page, never here."
                    }
                  />

                  <div className="mt-6 rounded-2xl border border-line bg-white p-6 sm:p-8">
                    <dl className="space-y-3.5 text-[0.9375rem]">
                      <Row label="Package" value={pkg.name} />
                      <Row
                        label="Session length"
                        value={`${pkg.sessionMinutes} minutes${pkg.hours ? ` · ${pkg.hours} hours total` : ""}`}
                      />
                      {slotISO ? (
                        <Row
                          label="Date & time"
                          value={`${format(toZonedTime(parseISO(slotISO), timezone), "EEE d MMM yyyy, h:mm a")}`}
                        />
                      ) : null}
                      <Row label="Time zone" value={timezone} />
                      <Row label="Student" value={`${student.name} · ${student.email}`} />
                    </dl>

                    <div className="mt-6 flex items-end justify-between border-t border-line pt-6">
                      <span className="text-[0.85rem] font-semibold text-ink-400">Total</span>
                      <span className="text-[2rem] leading-none text-ink-900">
                        {pkg.priceLKR === 0 ? "Free" : formatMoney("lk", pkg.prices)}
                      </span>
                    </div>

                    {payError ? <Notice tone="error">{payError}</Notice> : null}

                    <Button
                      onClick={handlePay}
                      disabled={paying}
                      size="lg"
                      variant="primary"
                      className="mt-6 w-full"
                    >
                      {paying ? (
                        <>
                          <Loader2 className="size-4 animate-spin" /> Processing…
                        </>
                      ) : pkg.priceLKR === 0 ? (
                        <>
                          Confirm free session <Arrow />
                        </>
                      ) : (
                        <>
                          <CreditCard className="size-4" /> Pay {formatMoney("lk", pkg.prices)} securely
                        </>
                      )}
                    </Button>

                    <p className="mt-4 flex items-center justify-center gap-2 text-[0.78rem] text-ink-400">
                      <Lock className="size-3.5" />
                      Secured by PayHere · Sandbox mode
                    </p>
                  </div>
                </section>
              ) : null}

              {/* ── 6. Confirmation ────────────────────────── */}
              {step === 5 && result && pkg ? (
                <Confirmation
                  result={result}
                  pkg={pkg}
                  student={{ name: student.name, email: student.email, subject: student.subject }}
                />
              ) : null}
            </motion.div>
          </AnimatePresence>

          {/* Small screens keep the controls under the step content. */}
          <div className="mt-8 xl:hidden">{navControls}</div>
        </div>

        {/* Summary rail */}
        {step < 5 ? (
          <aside className="min-w-0 xl:sticky xl:top-28 xl:self-start">
            <div className="overflow-hidden rounded-2xl border border-line bg-white shadow-[var(--shadow-card)]">
              <div className="border-b border-line bg-pine-900 px-6 py-5">
                <p className="text-[0.8rem] font-semibold text-accent-300">Your booking</p>
                <p className="mt-1.5 text-lg text-white">
                  {pkg ? pkg.name : "Nothing selected yet"}
                </p>
              </div>

              <div className="space-y-4 px-6 py-5 text-[0.875rem]">
                <SummaryRow
                  icon={Clock3}
                  label="Session"
                  value={pkg ? `${pkg.sessionMinutes} minutes, online` : "Not selected"}
                />
                <SummaryRow
                  icon={CalendarDays}
                  label="Date"
                  value={dayKey ? format(parseISO(dayKey), "EEE d MMM yyyy") : "Not selected"}
                />
                <SummaryRow
                  icon={Clock3}
                  label="Time"
                  value={
                    slotISO
                      ? `${format(toZonedTime(parseISO(slotISO), timezone), "h:mm a")} · ${timezone.split("/")[1]?.replace("_", " ")}`
                      : "Not selected"
                  }
                />
                <SummaryRow
                  icon={Globe}
                  label="Student"
                  value={student.name || "Not entered"}
                />
              </div>

              <div className="flex items-end justify-between border-t border-line px-6 py-5">
                <span className="text-[0.85rem] font-semibold text-ink-400">Total</span>
                <span className="text-[1.5rem] leading-none text-ink-900">
                  {pkg ? (pkg.priceLKR === 0 ? "Free" : formatMoney("lk", pkg.prices)) : "–"}
                </span>
              </div>
            </div>

            <div className="mt-4 hidden xl:block">{navControls}</div>

            <p className="mt-5 flex items-start gap-2.5 px-1 text-[0.78rem] leading-relaxed text-ink-400">
              <Lock className="mt-0.5 size-3.5 shrink-0" />
              Your session is confirmed only after payment. You will receive a calendar invite and a
              video link by email.
            </p>
          </aside>
        ) : null}
      </div>
    </div>
  );
}

function StepHeading({ id, title, copy }: { id: string; title: string; copy?: string }) {
  return (
    <div>
      <h2 id={id} className="text-[clamp(1.5rem,2.6vw,2rem)] leading-tight">
        {title}
      </h2>
      {copy ? <p className="mt-2.5 max-w-2xl text-[0.9375rem] text-ink-500">{copy}</p> : null}
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
      <dt className="text-ink-400">{label}</dt>
      <dd className="text-right font-medium text-ink-900">{value}</dd>
    </div>
  );
}

function SummaryRow({
  icon: Icon,
  label,
  value,
}: {
  icon: typeof Clock3;
  label: string;
  value: string;
}) {
  return (
    <div className="flex items-start gap-3">
      <Icon className="mt-0.5 size-4 shrink-0 text-brand-500" />
      <div className="min-w-0 flex-1">
        <p className="text-[0.75rem] font-semibold text-ink-400">{label}</p>
        <p className="mt-0.5 truncate font-medium text-ink-800">{value}</p>
      </div>
    </div>
  );
}

function Notice({ tone, children }: { tone: "warn" | "error"; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "mt-5 flex items-start gap-3 rounded-xl border p-4 text-[0.875rem]",
        tone === "error"
          ? "border-red-200 bg-red-50 text-red-700"
          : "border-accent-200 bg-accent-50 text-accent-600",
      )}
    >
      <AlertCircle className="mt-0.5 size-4 shrink-0" />
      <p>{children}</p>
    </div>
  );
}
