"use client";

import { useState } from "react";
import { CheckCircle2, Loader2 } from "lucide-react";
import { Field, Select, TextArea, TextInput } from "@/components/booking/fields";
import { Arrow, Button } from "@/components/ui/button";

const INTERESTS = [
  "University Commerce Subjects",
  "CIMA Certificate Level",
  "CIMA Operational / Management / Strategic",
  "CIMA Case Study",
  "Assignment & Research Guidance",
  "Career Mentoring",
  "Not sure yet",
];

export function ContactForm() {
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");

  if (state === "sent") {
    return (
      <div className="rounded-2xl border border-line bg-white p-10 text-center shadow-[var(--shadow-card)]">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-brand-600 text-white">
          <CheckCircle2 className="size-7" />
        </span>
        <h3 className="mt-6 text-[1.4rem]">Message received.</h3>
        <p className="mx-auto mt-3 max-w-md text-[0.9375rem] leading-relaxed text-ink-500">
          Thank you for getting in touch, you will have a reply within one working day.
        </p>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setState("sending");
        // Wire to an email service (Resend / SendGrid) via a route handler.
        setTimeout(() => setState("sent"), 900);
      }}
      className="grid gap-5 rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] sm:grid-cols-2 sm:p-8"
    >
      <Field label="Full name" htmlFor="c-name" required>
        <TextInput id="c-name" required autoComplete="name" placeholder="Amaya Fernando" />
      </Field>

      <Field label="Email address" htmlFor="c-email" required>
        <TextInput
          id="c-email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
        />
      </Field>

      <Field label="Phone / WhatsApp" htmlFor="c-phone">
        <TextInput id="c-phone" type="tel" autoComplete="tel" placeholder="+64 21 000 0000" />
      </Field>

      <Field label="Country" htmlFor="c-country">
        <Select id="c-country" defaultValue="New Zealand">
          <option>New Zealand</option>
          <option>Australia</option>
          <option>Sri Lanka</option>
          <option>Other</option>
        </Select>
      </Field>

      <Field className="sm:col-span-2" label="Course interested in" htmlFor="c-interest">
        <Select id="c-interest" defaultValue="">
          <option value="" disabled>
            Select an option…
          </option>
          {INTERESTS.map((i) => (
            <option key={i}>{i}</option>
          ))}
        </Select>
      </Field>

      <Field className="sm:col-span-2" label="Message" htmlFor="c-message" required>
        <TextArea
          id="c-message"
          rows={5}
          required
          placeholder="Tell me about your course, your exam timeline and where you would like support."
        />
      </Field>

      <div className="sm:col-span-2">
        <Button type="submit" size="lg" disabled={state === "sending"} className="w-full sm:w-auto">
          {state === "sending" ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Sending…
            </>
          ) : (
            <>
              Send message <Arrow />
            </>
          )}
        </Button>
      </div>
    </form>
  );
}
