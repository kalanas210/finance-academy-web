import Link from "next/link";
import type { ReactNode } from "react";

/**
 * The frame around signup, login and consent.
 *
 * Same warm paper band as PageHero, but centred and narrow: these pages are a
 * single task, not a section of the site to be browsed.
 */
export function AuthCard({
  eyebrow,
  title,
  copy,
  children,
  footer,
}: {
  eyebrow: string;
  title: string;
  copy?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
}) {
  return (
    /* page-hero is what the landscape-phone rule in globals.css keys off to
       leave the fixed header its own padding. Without it these pages slide
       under the header on a sideways phone. */
    <section className="page-hero relative overflow-hidden border-b border-line bg-canvas-2 pb-20 pt-[100px] lg:pb-24 lg:pt-[120px]">
      <div className="bg-dots absolute inset-0 opacity-60" />
      <div className="absolute inset-0 bg-[linear-gradient(180deg,var(--color-canvas-2)_10%,rgba(243,241,226,.35)_80%)]" />

      <div className="container-site relative">
        <div className="mx-auto w-full max-w-[520px]">
          <p className="eyebrow justify-center">{eyebrow}</p>
          <h1 className="mt-4 text-center text-[clamp(1.6rem,5vw,2.25rem)]">{title}</h1>
          {copy ? (
            <p className="mx-auto mt-4 max-w-[26rem] text-center text-[0.9375rem] leading-relaxed text-ink-500">
              {copy}
            </p>
          ) : null}

          <div className="mt-9 rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] sm:p-8">
            {children}
          </div>

          {footer ? (
            <p className="mt-6 text-center text-[0.9rem] text-ink-500">{footer}</p>
          ) : null}
        </div>
      </div>
    </section>
  );
}

/** The quiet inline link used under both forms. */
export function AuthCardLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="font-semibold text-brand-700 underline-offset-4 hover:underline">
      {children}
    </Link>
  );
}

/**
 * A form-level message.
 *
 * Three tones, because two were not enough. `error` is something the reader
 * got wrong and can fix. `info` is good news or a green-tinted aside.
 * `notice` is warm paper: for an answer that is final but not a failing, above
 * all the under-13 refusal, which should not be dressed in the same green the
 * site uses to say well done, nor in the red it uses to say try again.
 *
 * Every tone renders a live region so a message that appears after submitting
 * is announced rather than silently painted.
 */
export function FormNotice({
  tone = "error",
  children,
}: {
  tone?: "error" | "info" | "notice";
  children: ReactNode;
}) {
  const styles: Record<"error" | "info" | "notice", string> = {
    error: "border-red-200 bg-red-50 text-red-700",
    info: "border-brand-200 bg-brand-50 text-pine-800",
    notice: "border-line-strong bg-canvas-2 text-ink-800",
  };

  return (
    <p
      role={tone === "error" ? "alert" : "status"}
      className={`mb-5 rounded-xl border px-4 py-3 text-[0.875rem] leading-relaxed ${styles[tone]}`}
    >
      {children}
    </p>
  );
}
