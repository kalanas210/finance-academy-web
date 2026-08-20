"use client";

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
      {error ? (
        <p className="mt-1.5 text-[0.78rem] font-medium text-red-600">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-[0.78rem] text-ink-400">{hint}</p>
      ) : null}
    </div>
  );
}

export function TextInput({
  error,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { error?: string }) {
  return <input className={cn(control, "h-12", tone(error), className)} {...props} />;
}

export function TextArea({
  error,
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { error?: string }) {
  return <textarea className={cn(control, "py-3", tone(error), className)} {...props} />;
}

export function Select({
  error,
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { error?: string }) {
  return (
    <div className="relative">
      <select
        className={cn(control, "h-12 appearance-none pr-10", tone(error), className)}
        {...props}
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
