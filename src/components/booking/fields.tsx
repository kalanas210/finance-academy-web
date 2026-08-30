"use client";

import { useEffect, useRef } from "react";

import { cn } from "@/lib/utils";
import type { ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import type { InputHTMLAttributes } from "react";

/* 16px on phones is deliberate: iOS Safari zooms the whole page in whenever a
   focused control is smaller than that, and the reader is then left looking at
   a zoomed, half-off-screen form. The design size returns from sm up. */
const control =
  "w-full rounded-xl border bg-white px-4 text-base text-ink-900 transition placeholder:text-ink-300 focus:outline-none focus:ring-4 sm:text-[0.9375rem]";

const tone = (error?: string) =>
  error
    ? "border-red-300 focus:border-red-400 focus:ring-red-100"
    : "border-line focus:border-brand-400 focus:ring-brand-100";

export function Field({
  label,
  htmlFor,
  error,
  hint,
  required,
  children,
  className,
}: {
  label: string;
  htmlFor: string;
  error?: string;
  hint?: string;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label
        htmlFor={htmlFor}
        className="mb-2 flex items-center gap-1 text-[0.8rem] font-semibold text-ink-700"
      >
        {label}
        {required ? <span className="text-brand-500">*</span> : null}
      </label>
      {children}
      {/* The ids let the control point at whichever of these is showing, so a
          screen reader reads the error with the field instead of leaving the
          reader to find it. */}
      {error ? (
        <p id={`${htmlFor}-error`} className="mt-1.5 text-[0.78rem] font-medium text-red-600">
          {error}
        </p>
      ) : hint ? (
        <p id={`${htmlFor}-hint`} className="mt-1.5 text-[0.78rem] text-ink-400">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

/**
 * Ties a control to its message.
 *
 * Field renders the error and hint with predictable ids, so each control can
 * describe itself without the caller having to wire anything up. A caller that
 * passes its own aria-describedby keeps it, with ours appended.
 */
function describedBy(id: string | undefined, error: string | undefined, own?: string) {
  if (!id) return own;
  const mine = error ? `${id}-error` : `${id}-hint`;
  return own ? `${own} ${mine}` : mine;
}

export function TextInput({
  error,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { error?: string }) {
  return (
    <input
      className={cn(control, "h-12", tone(error), className)}
      aria-invalid={error ? true : undefined}
      {...props}
      aria-describedby={describedBy(props.id, error, props["aria-describedby"])}
    />
  );
}

export function TextArea({
  error,
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { error?: string }) {
  return (
    <textarea
      className={cn(control, "py-3", tone(error), className)}
      aria-invalid={error ? true : undefined}
      {...props}
      aria-describedby={describedBy(props.id, error, props["aria-describedby"])}
    />
  );
}

/**
 * A select that survives a Server Action.
 *
 * When a `<form action={fn}>` settles, React commits a real `form.reset()` on
 * the DOM node (`recursivelyResetForms` in react-dom). For a controlled
 * `<input>` or `<textarea>` that is harmless, because React writes the value to
 * the `value` ATTRIBUTE as well as the property, so the reset restores exactly
 * what was there. React does no equivalent for `<select>`: nothing puts
 * `selected` on the options, so a reset drops the choice back to the first
 * option, and because the `value` prop has not changed React sees nothing to
 * write and leaves it there.
 *
 * That asymmetry is invisible until an action REFUSES, which is the moment it
 * matters. On the custom-plan form it quietly forgets "2 sessions a week"; on
 * the offer composer it quietly switches the plan to whichever lesson sorts
 * first, and the teacher's next submit prices a different one. So a controlled
 * select re-asserts itself after every commit. An uncontrolled one (no `value`)
 * is left entirely alone, because for that one a reset is the correct behaviour.
 */
export function Select({
  error,
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { error?: string }) {
  const node = useRef<HTMLSelectElement>(null);
  const value = props.value;

  useEffect(() => {
    const el = node.current;
    if (!el || value === undefined) return;
    const next = String(value);
    if (el.value !== next) el.value = next;
  });

  return (
    <div className="relative">
      <select
        ref={node}
        className={cn(control, "h-12 appearance-none pr-10", tone(error), className)}
        aria-invalid={error ? true : undefined}
        {...props}
        aria-describedby={describedBy(props.id, error, props["aria-describedby"])}
      >
        {children}
      </select>
      <svg
        aria-hidden
        viewBox="0 0 12 8"
        className="pointer-events-none absolute right-4 top-1/2 size-3 -translate-y-1/2 text-ink-400"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M1 1.5 6 6.5l5-5" />
      </svg>
    </div>
  );
}
