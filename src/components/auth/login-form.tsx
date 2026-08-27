"use client";

import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Field, TextInput } from "@/components/booking/fields";
import { Arrow, Button } from "@/components/ui/button";
import { FormNotice } from "@/components/auth/auth-card";
import { loginAction, type AuthFormState } from "@/lib/auth-actions";

const EMPTY: AuthFormState = {};

export function LoginForm({ next }: { next?: string }) {
  const [state, formAction, pending] = useActionState(loginAction, EMPTY);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="grid gap-5">
      {state.error ? <FormNotice>{state.error}</FormNotice> : null}

      {/* Carries the page the visitor was trying to reach through the sign-in. */}
      {next ? <input type="hidden" name="next" value={next} /> : null}

      <Field label="Email address" htmlFor="l-email" required error={errors.email}>
        <TextInput
          id="l-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          error={errors.email}
        />
      </Field>

      <Field label="Password" htmlFor="l-password" required error={errors.password}>
        <TextInput
          id="l-password"
          name="password"
          type="password"
          required
          autoComplete="current-password"
          error={errors.password}
        />
      </Field>

      <Button type="submit" size="lg" disabled={pending} className="mt-1 w-full">
        {pending ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Signing you in
          </>
        ) : (
          <>
            Sign in <Arrow />
          </>
        )}
      </Button>
    </form>
  );
}
