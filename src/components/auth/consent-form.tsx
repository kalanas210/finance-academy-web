"use client";

import { useActionState, type ReactNode } from "react";
import { CircleCheck, Loader2 } from "lucide-react";
import { Arrow, Button, ButtonLink } from "@/components/ui/button";
import { FormNotice } from "@/components/auth/auth-card";
import { approveConsentAction, type ConsentActionState } from "@/lib/auth-actions";

const EMPTY: ConsentActionState = {};

export function ConsentForm({
  token,
  studentName,
  alreadyApproved,
  children,
}: {
  token: string;
  studentName: string;
  alreadyApproved: boolean;
  /** What is being agreed to. Rendered here so it clears with the form. */
  children?: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(approveConsentAction, EMPTY);

  if (alreadyApproved || state.done) {
    return (
      <div className="text-center">
        <span className="mx-auto grid size-14 place-items-center rounded-2xl bg-brand-600 text-white">
          <CircleCheck className="size-7" />
        </span>
        <h2 className="mt-6 text-[1.35rem]">Thank you, that is approved.</h2>
        <p className="mx-auto mt-3 max-w-md text-[0.9375rem] leading-relaxed text-ink-500">
          {studentName} can now book lessons, message their teachers and join a lesson room. We have
          let them know.
        </p>
        <ButtonLink href="/" variant="outline" size="md" className="mt-7">
          Go to Lemon Learning <Arrow />
        </ButtonLink>
      </div>
    );
  }

  return (
    <form action={formAction} className="grid gap-5">
      {children}

      {state.error ? <FormNotice>{state.error}</FormNotice> : null}

      <input type="hidden" name="token" value={token} />

      <Button type="submit" size="lg" disabled={pending} className="w-full">
        {pending ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Recording your approval
          </>
        ) : (
          <>
            I approve this account <Arrow />
          </>
        )}
      </Button>

      <p className="text-center text-[0.82rem] leading-relaxed text-ink-400">
        Not expecting this? Close this page and nothing will change. Reply to the email if you would
        like the account removed.
      </p>
    </form>
  );
}
