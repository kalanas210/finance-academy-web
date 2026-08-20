"use client";

import Link from "next/link";
import { useState } from "react";
import { motion } from "motion/react";
import { format, parseISO } from "date-fns";
import { toZonedTime } from "date-fns-tz";
import {
  CalendarPlus,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Mail,
  Video,
} from "lucide-react";
import type { BookingResult } from "@/lib/booking-types";
import type { CoachingPackage } from "@/lib/packages";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { cn, formatLKR } from "@/lib/utils";

export function Confirmation({
  result,
  pkg,
  student,
}: {
  result: BookingResult;
  pkg: CoachingPackage;
  student: { name: string; email: string; subject: string };
}) {
  const [copied, setCopied] = useState(false);
  const zoned = toZonedTime(parseISO(result.startISO), result.timezone);

  /* "failed" means the payment succeeded but the calendar write did not. The
     student must not be shown a meeting link in that case, because there is
     no event behind it. */
  const failed = result.calendarMode === "failed";
  const firstName = student.name.split(" ")[0];

  function downloadIcs() {
    const blob = new Blob([result.ics], { type: "text/calendar;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `finance-academy-${result.reference}.ics`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  async function copyLink() {
    await navigator.clipboard.writeText(result.meetingLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <section className="mx-auto max-w-3xl text-center">
      <motion.span
        initial={{ scale: 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ type: "spring", stiffness: 220, damping: 18 }}
        className="mx-auto grid size-16 place-items-center rounded-2xl bg-brand-600 text-white shadow-[0_14px_36px_-14px_rgba(14,90,174,.9)]"
      >
        <CheckCircle2 className="size-8" />
      </motion.span>

      <h2 className="mt-7 text-[clamp(1.75rem,3.4vw,2.5rem)] leading-tight">
        {failed ? `Payment received, ${firstName}.` : `You're booked, ${firstName}.`}
      </h2>
      <p className="mx-auto mt-4 max-w-xl text-[1.0625rem] leading-relaxed text-ink-500">
        {failed ? (
          <>
            Your session time is held against the reference below. The calendar invite could not be
            created automatically, so nothing has reached{" "}
            <span className="font-medium text-ink-900">{student.email}</span> yet. There is nothing
            further to pay.
          </>
        ) : (
          <>
            A calendar invite and the meeting link are on their way to{" "}
            <span className="font-medium text-ink-900">{student.email}</span>.
          </>
        )}
      </p>

      {/* Ticket */}
      <div className="mt-10 overflow-hidden rounded-2xl border border-line bg-white text-left shadow-[var(--shadow-lift)]">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-dashed border-line bg-navy-900 px-6 py-5 sm:px-8">
          <div>
            <p className="text-[0.68rem] font-bold uppercase tracking-[0.18em] text-accent-300">
              Booking reference
            </p>
            <p className="mt-1.5 font-mono text-lg font-semibold tracking-wider text-white">
              {result.reference}
            </p>
          </div>
          <span className="rounded-[5px] bg-white/10 px-3.5 py-1.5 text-[0.7rem] font-semibold uppercase tracking-[0.12em] text-white ring-1 ring-white/20">
            {result.calendarMode === "google"
              ? "Confirmed"
              : failed
                ? "Invite pending"
                : "Confirmed · demo mode"}
          </span>
        </div>

        <dl className="grid gap-6 px-6 py-7 sm:grid-cols-2 sm:px-8">
          <Detail label="Session">{pkg.name}</Detail>
          <Detail label="Focus">{student.subject || "To be confirmed"}</Detail>
          <Detail label="Date">{format(zoned, "EEEE d MMMM yyyy")}</Detail>
          <Detail label="Time">
            {format(zoned, "h:mm a")}, {pkg.sessionMinutes} minutes ({result.timezone})
          </Detail>
          <Detail label="Amount paid">
            {pkg.priceLKR === 0 ? "Free" : formatLKR(pkg.priceLKR)}
          </Detail>
          <Detail label="Delivered">
            {result.meetingLink ? "Online · video link below" : "Online · link to follow by email"}
          </Detail>
        </dl>

        {/* Meeting link, only when a real one exists */}
        {result.meetingLink ? (
        <div className="border-t border-line bg-canvas px-6 py-6 sm:px-8">
          <p className="flex items-center gap-2 text-[0.7rem] font-bold uppercase tracking-[0.16em] text-ink-400">
            <Video className="size-4 text-brand-500" /> Your meeting link
          </p>
          <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center">
            <code className="flex-1 truncate rounded-xl border border-line bg-white px-4 py-3 font-mono text-[0.85rem] text-ink-800">
              {result.meetingLink}
            </code>
            <button
              type="button"
              onClick={copyLink}
              className={cn(
                "inline-flex h-12 shrink-0 items-center justify-center gap-2 rounded-xl border px-5 text-[0.85rem] font-semibold transition",
                copied
                  ? "border-brand-500 bg-brand-500 text-white"
                  : "border-line-strong bg-white text-ink-800 hover:border-brand-400 hover:text-brand-700",
              )}
            >
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
        </div>
        ) : null}

        {/* Calendar actions */}
        <div className="flex flex-col gap-3 border-t border-line px-6 py-6 sm:flex-row sm:px-8">
          <a
            href={result.googleCalendarUrl}
            target="_blank"
            rel="noreferrer"
            className="group inline-flex h-12 flex-1 items-center justify-center gap-2.5 rounded-[5px] bg-navy-800 px-5 text-[0.875rem] font-semibold text-white transition hover:bg-navy-700"
          >
            <CalendarPlus className="size-4" /> Add to Google Calendar
          </a>
          <button
            type="button"
            onClick={downloadIcs}
            className="inline-flex h-12 flex-1 items-center justify-center gap-2.5 rounded-[5px] border border-line-strong bg-white px-5 text-[0.875rem] font-semibold text-ink-800 transition hover:border-brand-400 hover:text-brand-700"
          >
            <Download className="size-4" /> Download .ics
          </button>
        </div>
      </div>

      {failed ? (
        <div className="mt-5 rounded-xl border border-accent-200 bg-accent-50 px-4 py-3 text-left text-[0.8rem] leading-relaxed text-accent-600">
          <strong className="font-semibold">Your payment went through.</strong> The calendar step
          did not, so no invite has been sent yet. Quote booking reference{" "}
          <code className="font-mono font-semibold">{result.reference}</code>
          {result.paymentRef ? (
            <>
              {" "}
              and payment <code className="font-mono font-semibold">{result.paymentRef}</code>
            </>
          ) : null}{" "}
          when you{" "}
          <Link href="/contact" className="font-semibold underline underline-offset-2">
            get in touch
          </Link>
          , and Jayanath will confirm your session by email.
        </div>
      ) : result.calendarMode === "demo" ? (
        <p className="mt-5 rounded-xl border border-accent-200 bg-accent-50 px-4 py-3 text-left text-[0.8rem] leading-relaxed text-accent-600">
          <strong className="font-semibold">Demo mode.</strong> Google Calendar credentials are not
          configured yet, so no invite was actually sent and the link above is a placeholder. Add
          the credentials to <code className="font-mono">.env.local</code> and this same flow
          creates a real event with a Google Meet link.
        </p>
      ) : null}

      <div className="mt-10 flex flex-col items-center gap-3 sm:flex-row sm:justify-center">
        <ButtonLink href="/" variant="outline" size="lg">
          Back to home
        </ButtonLink>
        <ButtonLink href="/contact" size="lg">
          <Mail className="size-4" /> Message Jayanath <Arrow />
        </ButtonLink>
      </div>
    </section>
  );
}

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-[0.7rem] font-bold uppercase tracking-[0.14em] text-ink-300">{label}</dt>
      <dd className="mt-1.5 text-[0.9375rem] font-medium text-ink-900">{children}</dd>
    </div>
  );
}
