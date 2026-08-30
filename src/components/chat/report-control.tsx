"use client";

import { useActionState, useEffect, useId, useRef, useState } from "react";
import { CircleAlert, CircleCheck, Flag, Loader2 } from "lucide-react";

import { Field, TextArea } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { fileReportAction } from "@/lib/chat/actions";
import type { ActionState } from "@/lib/teacher-actions";
import { cn } from "@/lib/utils";

/**
 * "Tell us about this."
 *
 * There is no dialog anywhere in this codebase and S6 does not invent one: S4
 * refused the same temptation in `cancel-panel.tsx`, and the reason holds here
 * too. A modal traps focus, fights a phone keyboard, and has to be built to a
 * standard nobody has budget to maintain. So a report is a second state of the
 * thing it is reporting: a quiet link that expands in place into a reason and a
 * box, using the radio-card pattern the admin decision form already uses.
 *
 * The reasons are a fixed list rather than free text, because the queue on the
 * other end is read by a person triaging under time pressure and a sortable
 * reason is worth more than a paragraph. The paragraph is still offered, and it
 * is optional: a fourteen year old who is upset should be able to send this in
 * two taps.
 *
 * Nothing here decides anything. `fileReport` on the server resolves who is
 * being reported from the target itself and re-checks that this reader could
 * see the thing at all, so the hidden fields below are a note about which
 * message was on screen and never a claim about whose it was.
 */

export type ReportControlProps = {
  targetType: "message" | "lesson" | "profile" | "gig";
  messageId?: string;
  lessonSessionId?: string;
  teacherProfileId?: string;
  /** Quiet by default; "button" where it is the point of the panel it sits in. */
  tone?: "link" | "button";
};

const EMPTY: ActionState = {};

/**
 * The six reasons, shared with the admin queue.
 *
 * Written as the reader would say it, not as a policy would classify it. The
 * value is what the queue filters on and the label is what a child reads.
 */
const REASONS = [
  {
    value: "safety",
    label: "This made me feel unsafe",
    copy: "Anything that worried you about the person, or about meeting them.",
  },
  {
    value: "contact_details",
    label: "They asked me to talk somewhere else",
    copy: "A phone number, an email address, or a link to another app.",
  },
  {
    value: "inappropriate",
    label: "Something here is not appropriate",
    copy: "Language, images or subjects that do not belong in a lesson.",
  },
  {
    value: "harassment",
    label: "They are being unkind or pushy",
    copy: "Repeated messages, pressure, or anything that feels like bullying.",
  },
  { value: "spam", label: "This is spam or advertising", copy: "Selling something, or a message sent to lots of people." },
  { value: "other", label: "Something else", copy: "Tell us in your own words below and we will read it." },
];

export function ReportControl({
  targetType,
  messageId,
  lessonSessionId,
  teacherProfileId,
  tone = "link",
}: ReportControlProps) {
  const [open, setOpen] = useState(false);
  const [state, formAction, pending] = useActionState(fileReportAction, EMPTY);
  const firstReason = useRef<HTMLInputElement>(null);
  const confirmation = useRef<HTMLDivElement>(null);
  const panelId = useId();
  const errors = state.fieldErrors ?? {};

  /* Controlled, because React resets an uncontrolled form when the action
     settles and a refusal is a settled action. Losing a fourteen year old's
     written account of what upset them, and making them type it again, is not a
     thing this control gets to do. Same reasoning as the message composer. */
  const [reason, setReason] = useState("");
  const [detail, setDetail] = useState("");

  /* Opening moves focus into the form rather than leaving it on a link that is
     now behind the panel. Without this, a keyboard reader who pressed "Report"
     would have to tab through the whole form to find out it had opened. */
  useEffect(() => {
    if (open) firstReason.current?.focus();
  }, [open]);

  /* And filing moves it onto the confirmation, for the same reason in reverse.
     The form that held focus is unmounted below, which drops focus to the
     document body and starts a keyboard reader again from the top of the page,
     on the one control in this product where being sure it worked matters most.
     Managing focus on the way in and not on the way out is the asymmetry. */
  useEffect(() => {
    if (state.ok) confirmation.current?.focus();
  }, [state.ok]);

  /* Once it is filed there is nothing more to do here, so the form goes away
     and leaves the confirmation. Re-reporting the same message twice within a
     minute is not a thing anybody needs, and an open form invites it. */
  if (state.ok) {
    return (
      /* `w-full text-left` because the quiet variant sits in a message
         bubble's footer, which is a wrapping flex row and, on the right hand
         side of the thread, a right-aligned one. Without these the
         confirmation would be a narrow ragged column. */
      <div
        ref={confirmation}
        tabIndex={-1}
        className="mt-3 w-full text-left focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-100"
      >
        <Notice tone="ok" icon={CircleCheck} role="status">
          {state.ok}
        </Notice>
      </div>
    );
  }

  if (!open) {
    return tone === "button" ? (
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="w-full"
        aria-expanded={false}
        aria-controls={panelId}
        onClick={() => setOpen(true)}
      >
        <Flag className="size-4" /> Report a problem
      </Button>
    ) : (
      <button
        type="button"
        aria-expanded={false}
        aria-controls={panelId}
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1.5 text-[0.78rem] font-semibold text-ink-400 transition-colors hover:text-ink-900"
      >
        <Flag className="size-3.5" />
        {targetType === "message" ? "Report this message" : "Report a problem"}
      </button>
    );
  }

  return (
    <form
      id={panelId}
      action={formAction}
      /* `w-full text-left` for the same reason as the confirmation above: the
         quiet variant is a flex item in a message bubble's footer, and on the
         teacher's side of the thread that row is right-aligned. */
      className={cn(
        "grid w-full gap-4 rounded-xl border border-line bg-canvas p-4 text-left sm:p-5",
        tone === "link" && "mt-3",
      )}
    >
      <div>
        <p className="text-[0.9rem] font-semibold text-ink-900">Tell us what is wrong</p>
        <p className="mt-1 text-[0.8rem] leading-relaxed text-ink-500">
          A person reads every one of these. Nobody is told you sent it, and you can keep using
          Lemon Learning normally in the meantime.
        </p>
      </div>

      {state.error ? (
        <Notice tone="warn" icon={CircleAlert} role="alert">
          {state.error}
        </Notice>
      ) : null}

      {/* A note about what was on screen, never a claim about whose it is. The
          server resolves the reported person from the target row itself. */}
      <input type="hidden" name="targetType" value={targetType} />
      {messageId ? <input type="hidden" name="messageId" value={messageId} /> : null}
      {lessonSessionId ? (
        <input type="hidden" name="lessonSessionId" value={lessonSessionId} />
      ) : null}
      {teacherProfileId ? (
        <input type="hidden" name="teacherProfileId" value={teacherProfileId} />
      ) : null}

      <fieldset className="grid gap-2.5">
        <legend className="mb-2.5 text-[0.8rem] font-semibold text-ink-700">
          What is happening?
        </legend>
        {REASONS.map((option, index) => (
          <label
            key={option.value}
            className="flex cursor-pointer gap-3 rounded-xl border border-line bg-white p-3.5 transition-colors has-[:checked]:border-brand-400 has-[:checked]:bg-brand-50"
          >
            <input
              ref={index === 0 ? firstReason : undefined}
              type="radio"
              name="reason"
              value={option.value}
              required
              checked={reason === option.value}
              onChange={(event) => setReason(event.target.value)}
              className="mt-0.5 size-4 shrink-0 accent-brand-600"
            />
            <span>
              <span className="block text-[0.9rem] font-semibold text-ink-900">{option.label}</span>
              <span className="mt-1 block text-[0.8rem] leading-relaxed text-ink-500">
                {option.copy}
              </span>
            </span>
          </label>
        ))}
        {errors.reason ? (
          <p className="text-[0.78rem] font-medium text-red-600">{errors.reason}</p>
        ) : null}
      </fieldset>

      <Field
        label="Anything you want to add"
        htmlFor={`${panelId}-detail`}
        error={errors.detail}
        hint="Optional. Say as much or as little as you like."
      >
        <TextArea
          id={`${panelId}-detail`}
          name="detail"
          rows={3}
          maxLength={2000}
          error={errors.detail}
          value={detail}
          onChange={(event) => setDetail(event.target.value)}
        />
      </Field>

      <div className="flex flex-wrap gap-3">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Sending
            </>
          ) : (
            "Send this to us"
          )}
        </Button>
        <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
          Never mind
        </Button>
      </div>
    </form>
  );
}
