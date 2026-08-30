import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The signed-in area's building blocks.
 *
 * The account page grew these as local helpers. The teacher portal and the
 * admin panel need the same three shapes, so they move here rather than being
 * copied twice and drifting.
 */

export function Panel({
  title,
  action,
  children,
  className,
}: {
  title?: string;
  /** Sits opposite the title, for a small link or button. */
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] sm:p-8",
        className,
      )}
    >
      {title || action ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {title ? <h2 className="text-[1.125rem]">{title}</h2> : <span />}
          {action}
        </div>
      ) : null}
      <div className={title || action ? "mt-5" : undefined}>{children}</div>
    </div>
  );
}

/** Label left, value right, hairline between. */
export function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 py-3 first:pt-0">
      <span className="text-[0.85rem] font-semibold text-ink-700">{label}</span>
      <span className="text-[0.9375rem] text-ink-900">{value}</span>
    </div>
  );
}

export function Rows({ children }: { children: ReactNode }) {
  return <div className="divide-y divide-line">{children}</div>;
}

/**
 * A message about the state of something.
 *
 * Lemon for "needs your attention", pine for "this is fine", warm paper for
 * anything neutral. There is no red in the palette, which is deliberate: this
 * is a site for schoolchildren and their parents, and an alarm colour would
 * be doing more work than any of these messages deserve.
 */
export function Notice({
  tone = "info",
  icon: Icon,
  title,
  role,
  children,
}: {
  tone?: "info" | "ok" | "warn";
  icon?: React.ComponentType<{ className?: string }>;
  title?: string;
  /**
   * Pass this whenever the notice APPEARS in response to something the reader
   * just did, rather than being part of the page they loaded.
   *
   * Without it the box is painted silently: a screen reader hears nothing, and
   * the reader is left with a re-enabled button and no idea whether anything
   * happened. `FormNotice` in `src/components/auth/auth-card.tsx` already writes
   * this rule down for the auth forms; this is the same rule for the panels.
   *
   * `"alert"` interrupts and is for the cases where believing it worked would be
   * wrong: a soft-blocked message is the one place on this platform where a
   * message is accepted and not delivered. `"status"` waits its turn and is for
   * a confirmation.
   */
  role?: "status" | "alert";
  children: ReactNode;
}) {
  const styles = {
    info: { box: "border-line-strong bg-canvas-2", icon: "text-ink-500" },
    ok: { box: "border-brand-200 bg-brand-50", icon: "text-brand-600" },
    warn: { box: "border-accent-200 bg-accent-50", icon: "text-accent-600" },
  }[tone];

  return (
    <div
      role={role}
      aria-live={role === "alert" ? "assertive" : role === "status" ? "polite" : undefined}
      className={cn("flex gap-4 rounded-2xl border p-6", styles.box)}
    >
      {Icon ? <Icon className={cn("mt-0.5 size-5 shrink-0", styles.icon)} /> : null}
      <div>
        {title ? <h2 className="text-[1.0625rem] font-semibold text-ink-900">{title}</h2> : null}
        <div className={cn("text-[0.9rem] leading-relaxed text-ink-700", title && "mt-1.5")}>
          {children}
        </div>
      </div>
    </div>
  );
}

/** A small state label. Quiet by default, lemon where it wants a decision. */
export function Pill({
  tone = "neutral",
  children,
}: {
  tone?: "neutral" | "ok" | "warn" | "muted";
  children: ReactNode;
}) {
  const styles = {
    neutral: "border-line-strong bg-canvas-2 text-ink-700",
    ok: "border-brand-200 bg-brand-50 text-brand-700",
    warn: "border-accent-200 bg-accent-50 text-accent-600",
    muted: "border-line bg-canvas text-ink-400",
  }[tone];

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[5px] border px-2.5 py-1 text-[0.75rem] font-semibold",
        styles,
      )}
    >
      {children}
    </span>
  );
}

/** What a list looks like when there is nothing in it yet. */
export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-2xl border border-dashed border-line-strong bg-canvas-2 px-6 py-12 text-center">
      <p className="text-[0.9375rem] text-ink-500">{children}</p>
    </div>
  );
}
