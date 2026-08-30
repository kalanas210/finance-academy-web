import Link from "next/link";
import { cn } from "@/lib/utils";
import type { ComponentPropsWithoutRef, ComponentPropsWithRef, ReactNode } from "react";

type Variant = "primary" | "secondary" | "outline" | "ghost" | "light";
type Size = "sm" | "md" | "lg";

const base =
  "group relative inline-flex items-center justify-center gap-3 rounded-[6px] font-semibold whitespace-nowrap transition-colors duration-200 disabled:opacity-55 disabled:pointer-events-none";

const variants: Record<Variant, string> = {
  /* The single call-to-action colour, on light and dark alike: lemon. */
  primary: "bg-accent-400 text-pine-950 hover:bg-accent-300",
  /* Paired with primary on dark backgrounds. */
  secondary: "bg-[#fdfcf3] text-pine-950 hover:bg-white",
  outline: "border border-line-strong bg-white text-ink-900 hover:border-brand-500 hover:text-brand-700",
  light: "border border-white/35 text-white hover:border-white hover:bg-white/10",
  ghost: "text-ink-700 hover:text-brand-700",
};

const sizes: Record<Size, string> = {
  sm: "h-11 px-5 text-[0.8125rem]",
  md: "h-[52px] px-6 text-[0.875rem]",
  lg: "h-[60px] px-7 text-[0.9375rem]",
};

type CommonProps = {
  variant?: Variant;
  size?: Size;
  className?: string;
  children: ReactNode;
};

/*
 * `ComponentPropsWithRef`, not `WithoutRef`. React 19 passes `ref` to a
 * function component as an ordinary prop, so the spread below forwards it to
 * the real <button> with no forwardRef wrapper. A caller that has to move
 * focus onto a button it just revealed needs that, and the alternative is a
 * hand-rolled <button> beside the design system that drifts away from it.
 */
export function Button({
  variant = "primary",
  size = "md",
  className,
  children,
  ...props
}: CommonProps & ComponentPropsWithRef<"button">) {
  return (
    <button className={cn(base, variants[variant], sizes[size], className)} {...props}>
      {children}
    </button>
  );
}

export function ButtonLink({
  variant = "primary",
  size = "md",
  className,
  children,
  href,
  ...props
}: CommonProps & { href: string } & Omit<
    ComponentPropsWithoutRef<typeof Link>,
    "href" | "className" | "children"
  >) {
  return (
    <Link href={href} className={cn(base, variants[variant], sizes[size], className)} {...props}>
      {children}
    </Link>
  );
}

/** Square-cornered arrow that nudges on hover, matching the button geometry. */
export function Arrow({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 16 16"
      aria-hidden
      className={cn(
        "size-4 shrink-0 transition-transform duration-200 group-hover:translate-x-1",
        className,
      )}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="square"
    >
      <path d="M2 8h11M9 4l4.5 4L9 12" />
    </svg>
  );
}
