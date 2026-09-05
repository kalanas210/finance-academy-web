"use client";

import { useState } from "react";
import { CheckCircle2, Star } from "lucide-react";
import { Field, Select, TextArea, TextInput } from "@/components/booking/fields";
import { Arrow, Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const DISPLAY_OPTIONS = [
  "My full name",
  "First name only",
  "Initials only",
  "Keep me anonymous",
];

type Role = "student" | "parent" | "teacher";

/** Per-role copy for the two fields that mean something different depending
    on who is writing: a parent isn't naming their own course, and a teacher
    isn't naming a university. Rating, the testimonial itself, display
    preference and consent stay identical for all three - the experience
    being shared differs, not how it's collected. */
const ROLE_COPY: Record<
  Role,
  { courseLabel: string; coursePlaceholder: string; showQualification: boolean }
> = {
  student: {
    courseLabel: "Course or subject",
    coursePlaceholder: "CIMA Management Level",
    showQualification: true,
  },
  parent: {
    courseLabel: "Your child's course or subject",
    coursePlaceholder: "NCEA Level 2 Accounting",
    showQualification: false,
  },
  teacher: {
    courseLabel: "Subjects you teach",
    coursePlaceholder: "CIMA, A-Level Economics",
    showQualification: false,
  },
};

export function TestimonialForm() {
  const [role, setRole] = useState<Role>("student");
  const [rating, setRating] = useState(5);
  const [hover, setHover] = useState<number | null>(null);
  const [sent, setSent] = useState(false);
  const roleCopy = ROLE_COPY[role];

  if (sent) {
    return (
      <div className="rounded-2xl border border-line bg-white p-10 text-center shadow-[var(--shadow-card)]">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-brand-600 text-white">
          <CheckCircle2 className="size-7" />
        </span>
        <h3 className="mt-6 text-[1.4rem]">Thank you for sharing.</h3>
        <p className="mx-auto mt-3 max-w-md text-[0.9375rem] leading-relaxed text-ink-500">
          Your feedback has been received. Nothing is published until you have confirmed exactly how
          you would like to be credited.
        </p>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setSent(true);
      }}
      className="grid gap-5 rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] sm:grid-cols-2 sm:p-8"
    >
      <Field className="sm:col-span-2" label="I am a" htmlFor="t-role">
        <Select
          id="t-role"
          value={role}
          onChange={(e) => setRole(e.target.value as Role)}
        >
          <option value="student">Student</option>
          <option value="parent">Parent or guardian</option>
          <option value="teacher">Teacher</option>
        </Select>
      </Field>

      <Field label="Your name" htmlFor="t-name" required>
        <TextInput id="t-name" required placeholder="Amaya Fernando" />
      </Field>

      <Field label="Country" htmlFor="t-country">
        <Select id="t-country" defaultValue="New Zealand">
          <option>New Zealand</option>
          <option>Australia</option>
          <option>Sri Lanka</option>
          <option>Other</option>
        </Select>
      </Field>

      <Field label={roleCopy.courseLabel} htmlFor="t-course" required>
        <TextInput id="t-course" required placeholder={roleCopy.coursePlaceholder} />
      </Field>

      {roleCopy.showQualification ? (
        <Field label="University or qualification" htmlFor="t-uni">
          <TextInput id="t-uni" placeholder="University of Auckland" />
        </Field>
      ) : null}

      <div className="sm:col-span-2">
        <span className="mb-2 block text-[0.8rem] font-semibold text-ink-700">Your rating</span>
        <div className="-ml-2 flex flex-wrap items-center gap-px sm:gap-1">
          {[1, 2, 3, 4, 5].map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => setRating(n)}
              onMouseEnter={() => setHover(n)}
              onMouseLeave={() => setHover(null)}
              aria-label={`${n} star${n > 1 ? "s" : ""}`}
              className="grid size-11 place-items-center transition-transform hover:scale-110"
            >
              <Star
                className={cn(
                  "size-7 transition-colors",
                  n <= (hover ?? rating)
                    ? "fill-accent-400 text-accent-400"
                    : "fill-transparent text-line-strong",
                )}
              />
            </button>
          ))}
          <span className="ml-1 text-[0.85rem] text-ink-400 sm:ml-2">{rating} of 5</span>
        </div>
      </div>

      <Field className="sm:col-span-2" label="Your testimonial" htmlFor="t-body" required>
        <TextArea
          id="t-body"
          rows={5}
          required
          placeholder="What changed for you across the sessions?"
        />
      </Field>

      <Field
        className="sm:col-span-2"
        label="How should we credit you?"
        htmlFor="t-display"
        hint="Nothing is published without your consent, you can change this at any time."
      >
        <Select id="t-display" defaultValue={DISPLAY_OPTIONS[1]}>
          {DISPLAY_OPTIONS.map((o) => (
            <option key={o}>{o}</option>
          ))}
        </Select>
      </Field>

      <div className="space-y-3 sm:col-span-2">
        <Consent>I give permission to display my testimonial on this website.</Consent>
        <Consent>I give permission to display my photograph alongside it.</Consent>
      </div>

      <div className="sm:col-span-2">
        <Button type="submit" size="lg" className="w-full sm:w-auto">
          Submit testimonial <Arrow />
        </Button>
      </div>
    </form>
  );
}

function Consent({ children }: { children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer items-start gap-3 rounded-xl bg-canvas p-4">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-[var(--color-brand-600)]" />
      <span className="text-[0.85rem] leading-relaxed text-ink-600">{children}</span>
    </label>
  );
}
