"use client";

import { useActionState, useState } from "react";
import { usePathname } from "next/navigation";
import { CircleAlert, MessagesSquare } from "lucide-react";

import { Field, Select, TextArea, TextInput } from "@/components/booking/fields";
import { Arrow, Button, ButtonLink } from "@/components/ui/button";
import { Notice, Panel } from "@/components/ui/panel";
import { requestCustomPlanAction } from "@/lib/chat/offer-actions";
import { formatCurrency } from "@/lib/money";
import type { Currency } from "@/lib/regions";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * "Request a custom plan", on the public teacher profile.
 *
 * This is one of exactly two things that can open a conversation, and it is the
 * only one a student can do without having booked first. That is the whole
 * shape of the no-cold-DMs rule: a teacher has no way at all to reach a student
 * who has not either booked with them or sent one of these.
 *
 * Submitting it creates the request, opens the thread and takes the student
 * straight there. A 13 to 15 account whose parent has not approved it is
 * refused by `createCustomRequest`, in the same words checkout and the lesson
 * page use, so nobody is told one thing here and something else there.
 *
 * Signed out, the panel does not hide: it says what the form is for and links
 * to sign in with a `next` back to this profile. A control that quietly
 * disappears for half the readers looks broken rather than gated, which is the
 * same reasoning `GigCard` gives for always rendering its book button.
 *
 * ── Why every field is controlled ────────────────────────────────────────────
 *
 * React resets an uncontrolled `<form action={fn}>` when the action settles, and
 * it does that whether the action succeeded or refused. `src/components/chat/
 * composer.tsx` states the same reasoning for the message box, and it applies
 * here with more force: the one refusal a student is most likely to meet is the
 * content filter, and its message asks them to take a phone number out of what
 * they wrote. An uncontrolled form would blank all four boxes at exactly that
 * moment, leaving three paragraphs gone and nothing left to edit. So the values
 * live in state and survive every refusal; only a success navigates away.
 */

const EMPTY: ActionState = {};

/** More than two a day is not a tutoring rhythm. Matches the server's cap. */
const SESSIONS_PER_WEEK = [1, 2, 3, 4, 5, 6, 7];

export type CustomPlanFormProps = {
  teacherProfileId: string;
  teacherName: string;
  /** Formatted for the budget hint, e.g. "NZ$". */
  currency: Currency;
  /** False when the reader is signed out; the panel then links to /login?next=… */
  signedIn: boolean;
};

export function CustomPlanForm({
  teacherProfileId,
  teacherName,
  currency,
  signedIn,
}: CustomPlanFormProps) {
  const [state, formAction, pending] = useActionState(requestCustomPlanAction, EMPTY);
  const errors = state.fieldErrors ?? {};
  const pathname = usePathname();

  /* Held here so a refusal cannot take them away. See the note above. */
  const [subject, setSubject] = useState("");
  const [goals, setGoals] = useState("");
  const [preferredSchedule, setPreferredSchedule] = useState("");
  const [sessionsPerWeek, setSessionsPerWeek] = useState("");
  const [budget, setBudget] = useState("");

  const firstName = teacherName.split(/\s+/)[0] || teacherName;

  if (!signedIn) {
    return (
      <Panel title={`Ask ${firstName} for a custom plan`}>
        <p className="text-[0.9375rem] leading-relaxed text-ink-700">
          Tell {firstName} what you are working towards, when you are usually free and roughly how
          often you would like to meet. They can reply with a plan of several lessons at a price for
          the whole thing, and you decide from there.
        </p>
        <p className="mt-6">
          <ButtonLink href={`/login?next=${encodeURIComponent(pathname)}`} size="sm">
            Sign in to ask <Arrow />
          </ButtonLink>
        </p>
      </Panel>
    );
  }

  return (
    <Panel title={`Ask ${firstName} for a custom plan`}>
      <p className="text-[0.9375rem] leading-relaxed text-ink-700">
        Tell {firstName} what you are working towards. They can reply with a plan of several
        lessons at one price, and nothing is booked or charged until you accept it.
      </p>

      <form action={formAction} className="mt-6 grid gap-5">
        {/* Announced, not just painted. This appears only after a submit, and
            the refusal a student is most likely to see asks them to change
            something in the form below it. */}
        {state.error ? (
          <Notice tone="warn" icon={CircleAlert} role="alert">
            {state.error}
          </Notice>
        ) : null}

        <input type="hidden" name="teacherProfileId" value={teacherProfileId} />

        <Field
          label="What do you need help with"
          htmlFor="plan-subject"
          error={errors.subject}
          required
          hint="A subject, a paper, or the exam you are sitting."
        >
          <TextInput
            id="plan-subject"
            name="subject"
            required
            maxLength={120}
            error={errors.subject}
            placeholder="NCEA Level 2 Chemistry"
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          />
        </Field>

        <Field
          label="What would you like to get out of it"
          htmlFor="plan-goals"
          error={errors.goals}
          hint="Optional. Topics you keep losing marks on, a date you are working towards, the book you are using."
        >
          <TextArea
            id="plan-goals"
            name="goals"
            rows={4}
            maxLength={1500}
            error={errors.goals}
            placeholder="I keep losing marks on titration calculations and my exam is in November."
            value={goals}
            onChange={(event) => setGoals(event.target.value)}
          />
        </Field>

        <Field
          label="When are you usually free"
          htmlFor="plan-schedule"
          error={errors.preferredSchedule}
          hint="Optional. Weekday evenings, Saturday mornings, that sort of thing."
        >
          <TextInput
            id="plan-schedule"
            name="preferredSchedule"
            maxLength={200}
            error={errors.preferredSchedule}
            placeholder="Weekday evenings after 6, or Sunday mornings"
            value={preferredSchedule}
            onChange={(event) => setPreferredSchedule(event.target.value)}
          />
        </Field>

        <div className="grid gap-5 sm:grid-cols-2">
          <Field
            label="Sessions a week"
            htmlFor="plan-sessions"
            error={errors.sessionsPerWeek}
            hint="Optional. A rough idea is plenty."
          >
            <Select
              id="plan-sessions"
              name="sessionsPerWeek"
              error={errors.sessionsPerWeek}
              value={sessionsPerWeek}
              onChange={(event) => setSessionsPerWeek(event.target.value)}
            >
              <option value="">Not sure yet</option>
              {SESSIONS_PER_WEEK.map((count) => (
                <option key={count} value={count}>
                  {count === 1 ? "One a week" : `${count} a week`}
                </option>
              ))}
            </Select>
          </Field>

          <Field
            label={`Budget in mind, in ${currency}`}
            htmlFor="plan-budget"
            error={errors.budget}
            hint={`Optional. For example ${formatCurrency(200, currency)} for the whole plan.`}
          >
            <TextInput
              id="plan-budget"
              name="budget"
              inputMode="decimal"
              error={errors.budget}
              placeholder={formatCurrency(0, currency).replace(/0$/, "")}
              value={budget}
              onChange={(event) => setBudget(event.target.value)}
            />
          </Field>
        </div>

        <Notice tone="info" icon={MessagesSquare}>
          <p>
            Sending this opens a chat with {firstName}. Keep contact details and links to other
            apps out of it: everything about your lessons, including the join link, stays here on
            Lemon Learning.
          </p>
        </Notice>

        <Button type="submit" size="md" disabled={pending} className="w-full">
          {pending ? "Sending your request" : "Send this request"}
        </Button>
      </form>
    </Panel>
  );
}
