"use client";

import { useActionState, useState } from "react";
import { CircleAlert } from "lucide-react";

import { FormNotice } from "@/components/auth/auth-card";
import { Field, TextArea } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice, Panel } from "@/components/ui/panel";
import { cancelBookingAction } from "@/lib/booking-actions";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * Cancelling a lesson, confirmed in place.
 *
 * There is no dialog anywhere in this codebase and S4 does not invent one. The
 * confirmation is a second state of this panel instead: the button swaps for a
 * plain statement of what is about to happen, and the reader has to press a
 * different button to go through with it.
 *
 * The whole design of this panel is that a student reads the consequence before
 * they can act on it, not after. Cancelling cannot be undone, and inside the 24
 * hour window it costs them the payment, so both of those sentences are on
 * screen above the confirm button rather than in a tooltip or an email. The
 * money sentence comes from `refundOutlook`, the same function the action puts
 * in the cancellation email, so what they are told here and what they are told
 * afterwards cannot drift.
 *
 * Whether cancelling is allowed at all, and what it costs, is decided by
 * `evaluateBookingChange` on the server. This component renders that answer and
 * never works one out: the action re-runs the same evaluation before it writes
 * anything, so a stale page cannot buy anyone a better outcome.
 */

const EMPTY: ActionState = {};

type Props = {
  reference: string;
  /** Whether the policy allows this actor to cancel right now. */
  allowed: boolean;
  /** The policy's own sentence about the rule. */
  policyMessage: string;
  /** What happens to the money, from `refundOutlook`. */
  moneyLine: string;
  /** Reads differently for the person losing the lesson and the person teaching it. */
  actor: "student" | "teacher" | "admin";
  /** True when a teacher could still waive the late fee, so we can say so. */
  waivable: boolean;
};

export function CancelPanel({
  reference,
  allowed,
  policyMessage,
  moneyLine,
  actor,
  waivable,
}: Props) {
  const [state, formAction, pending] = useActionState(cancelBookingAction, EMPTY);
  const [confirming, setConfirming] = useState(false);

  /* Once it is cancelled the page's own data is refreshed by the action, so all
     this panel owes the reader is the outcome sentence. */
  if (state.ok) {
    return (
      <Panel title="Cancelled">
        <FormNotice tone="info">{state.ok}</FormNotice>
        <p className="text-[0.9rem] leading-relaxed text-ink-500">
          The time has gone back on your teacher&rsquo;s calendar. You can book another whenever
          you are ready.
        </p>
      </Panel>
    );
  }

  if (!allowed) {
    return (
      <Panel title={actor === "student" ? "Cancelling this lesson" : "Cancelling"}>
        <Notice tone="warn" icon={CircleAlert}>
          {policyMessage}
        </Notice>
      </Panel>
    );
  }

  return (
    <Panel title={actor === "student" ? "Cancelling this lesson" : "Cancelling"}>
      {state.error ? <FormNotice tone="error">{state.error}</FormNotice> : null}

      {!confirming ? (
        <>
          <p className="text-[0.9rem] leading-relaxed text-ink-700">{policyMessage}</p>
          <p className="mt-2 text-[0.9rem] leading-relaxed text-ink-700">{moneyLine}</p>
          {waivable ? (
            <p className="mt-2 text-[0.85rem] leading-relaxed text-ink-500">
              If you would rather not lose the payment, message your teacher first. They can waive
              the late change fee, and then cancelling refunds you in full.
            </p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-5"
            onClick={() => setConfirming(true)}
          >
            Cancel this lesson
          </Button>
        </>
      ) : (
        <form action={formAction} className="grid gap-5">
          <input type="hidden" name="reference" value={reference} />

          {/* Lemon rather than red, per the palette. The weight comes from the
              words, which say plainly that this is final and what it costs. */}
          <Notice tone="warn" icon={CircleAlert} title="This cannot be undone">
            <p>
              {actor === "student"
                ? "Cancelling ends this lesson for good. The time goes straight back on your teacher's calendar, and getting it back means booking again."
                : "Cancelling ends this lesson for good and tells the student it is off. The time goes straight back on your calendar."}
            </p>
            <p className="mt-2 font-semibold text-ink-900">{moneyLine}</p>
          </Notice>

          <Field
            label={actor === "student" ? "Why are you cancelling? (optional)" : "Reason (optional)"}
            htmlFor="cancel-reason"
            hint="Your teacher sees this. A line is plenty."
          >
            <TextArea
              id="cancel-reason"
              name="reason"
              rows={3}
              maxLength={500}
              placeholder="Something has come up and I cannot make this time."
            />
          </Field>

          <div className="flex flex-wrap gap-3">
            <Button type="submit" variant="primary" size="sm" disabled={pending}>
              {pending ? "Cancelling…" : "Yes, cancel this lesson"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={pending}
              onClick={() => setConfirming(false)}
            >
              Keep this lesson
            </Button>
          </div>
        </form>
      )}
    </Panel>
  );
}
