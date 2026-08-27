"use client";

import { useActionState, useState } from "react";
import { Loader2 } from "lucide-react";
import { Field, TextInput } from "@/components/booking/fields";
import { Arrow, Button } from "@/components/ui/button";
import { FormNotice } from "@/components/auth/auth-card";
import { signupAction, type AuthFormState } from "@/lib/auth-actions";
import { ADULT_AGE, ageInYears, MIN_SIGNUP_AGE, parseDateOfBirth } from "@/lib/age";

const EMPTY: AuthFormState = {};

/**
 * Signup.
 *
 * The parent fields appear as soon as the date of birth says the student is
 * under 18, so nobody is asked for a guardian they do not need. That is a
 * convenience only: the same rules run again in the server action, which is
 * the one that decides.
 */
export function SignupForm() {
  const [state, formAction, pending] = useActionState(signupAction, EMPTY);
  const [dob, setDob] = useState("");

  const age = ageOf(dob);
  const needsParent = age !== null && age < ADULT_AGE && age >= MIN_SIGNUP_AGE;
  /* Under 16 the address gates the account; at 16 and 17 it is contact detail
     the client asked to hold. Either way we need it before we can continue. */
  const parentGates = needsParent && age <= 15;
  const tooYoung = age !== null && age < MIN_SIGNUP_AGE;

  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="grid gap-5">
      {state.error ? (
        <div className="-mb-1">
          <FormNotice tone={state.refused ? "notice" : "error"}>{state.error}</FormNotice>
        </div>
      ) : null}

      <Field label="Full name" htmlFor="s-name" required error={errors.name}>
        <TextInput
          id="s-name"
          name="name"
          required
          autoComplete="name"
          placeholder="Amaya Fernando"
          error={errors.name}
        />
      </Field>

      <Field label="Email address" htmlFor="s-email" required error={errors.email}>
        <TextInput
          id="s-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          error={errors.email}
        />
      </Field>

      <Field
        label="Password"
        htmlFor="s-password"
        required
        error={errors.password}
        hint="At least 8 characters."
      >
        <TextInput
          id="s-password"
          name="password"
          type="password"
          required
          minLength={8}
          autoComplete="new-password"
          error={errors.password}
        />
      </Field>

      <Field
        label="Date of birth"
        htmlFor="s-dob"
        required
        error={errors.dateOfBirth}
        hint={
          tooYoung
            ? undefined
            : "We ask so we know what a safe account looks like for you."
        }
      >
        <TextInput
          id="s-dob"
          name="dateOfBirth"
          type="date"
          required
          max={today()}
          value={dob}
          onChange={(e) => setDob(e.target.value)}
          error={errors.dateOfBirth}
        />
      </Field>

      {tooYoung ? (
        <FormNotice tone="notice">
          Lemon Learning is for students aged 13 and over. If you are learning with us through a
          parent or your school, ask them to get in touch and we will help.
        </FormNotice>
      ) : null}

      {needsParent ? (
        <div className="grid gap-5 rounded-xl border border-line bg-canvas px-5 py-5">
          <div>
            <h2 className="text-[1rem] font-semibold text-ink-900">
              {parentGates ? "Your parent or guardian" : "A parent or guardian we can reach"}
            </h2>
            <p className="mt-1.5 text-[0.85rem] leading-relaxed text-ink-500">
              {parentGates
                ? "Because you are under 16, we will email them a link to approve your account. You can look around the site straight away. Booking a lesson, messaging a teacher and joining a lesson open up once they say yes."
                : "You can approve your own account at your age. We still keep a contact for a parent or guardian, in case we ever need to reach one."}
            </p>
          </div>

          <Field label="Parent or guardian name" htmlFor="s-parent-name">
            <TextInput
              id="s-parent-name"
              name="parentName"
              autoComplete="off"
              placeholder="Nadeesha Fernando"
            />
          </Field>

          <Field
            label="Parent or guardian email"
            htmlFor="s-parent-email"
            required
            error={errors.parentEmail}
          >
            <TextInput
              id="s-parent-email"
              name="parentEmail"
              type="email"
              required
              autoComplete="off"
              placeholder="parent@example.com"
              error={errors.parentEmail}
            />
          </Field>
        </div>
      ) : null}

      <Button type="submit" size="lg" disabled={pending || tooYoung} className="mt-1 w-full">
        {pending ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Creating your account
          </>
        ) : (
          <>
            Create account <Arrow />
          </>
        )}
      </Button>

      <div className="rounded-xl border border-line bg-canvas px-5 py-4">
        <p className="text-[0.85rem] leading-relaxed text-ink-500">
          Every lesson is recorded automatically, so we can keep students safe. Recordings are kept
          for 30 days and then deleted, and only our admin team can ever view one. Creating an
          account means you agree to that.
        </p>
      </div>
    </form>
  );
}

function today() {
  return new Date().toISOString().slice(0, 10);
}

function ageOf(value: string) {
  const dob = parseDateOfBirth(value);
  if (!dob) return null;
  const age = ageInYears(dob);
  return age >= 0 && age <= 120 ? age : null;
}
