"use client";

import { useActionState } from "react";
import { Loader2 } from "lucide-react";
import { Field, TextInput } from "@/components/booking/fields";
import { Arrow, Button } from "@/components/ui/button";
import { FormNotice } from "@/components/auth/auth-card";
import { adminLoginAction, type AdminFormState } from "@/lib/admin-auth-actions";

/**
 * The same form as the public one, pointed at the other instance.
 *
 * It reuses Field, TextInput, Button and FormNotice rather than growing a
 * parallel set, per the house rule about not inventing a second vocabulary. The
 * only real differences are the action it posts to and the absence of any way
 * out of it: no signup link, no password reset. Both are deliberate and both are
 * explained on the page that renders this.
 */

const EMPTY: AdminFormState = {};

export function AdminLoginForm({ next }: { next?: string }) {
  const [state, formAction, pending] = useActionState(adminLoginAction, EMPTY);
  const errors = state.fieldErrors ?? {};

  return (
    <form action={formAction} className="grid gap-5">
      {state.error ? <FormNotice>{state.error}</FormNotice> : null}

      {/* Carries the page the admin was trying to reach through the sign-in. */}
      {next ? <input type="hidden" name="next" value={next} /> : null}

      <Field label="Email address" htmlFor="a-email" required error={errors.email}>
        <TextInput
          id="a-email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@example.com"
          error={errors.email}
        />
      </Field>

      <Field label="Password" htmlFor="a-password" required error={errors.password}>
        <TextInput
          id="a-password"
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
