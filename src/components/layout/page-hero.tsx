import Link from "next/link";
import { ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

type Props = {
  eyebrow: string;
  title: ReactNode;
  copy?: ReactNode;
  breadcrumb: string;
  children?: ReactNode;
};

/** Shared warm-paper band at the top of every inner page, below the header. */
export function PageHero({ eyebrow, title, copy, breadcrumb, children }: Props) {
  return (
    <section className="page-hero relative overflow-hidden border-b border-line bg-canvas-2 pb-16 pt-[100px] lg:pb-20 lg:pt-[120px]">
      <div className="bg-dots absolute inset-0 opacity-60" />
      {/* A quiet wash keeps the left readable while the dots stay visible
          towards the right of the band. */}
      <div className="absolute inset-0 bg-[linear-gradient(90deg,var(--color-canvas-2)_20%,rgba(243,241,226,.3)_75%)]" />

      <div className="container-site relative">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[0.78rem] text-ink-400">
          <Link href="/" className="transition-colors hover:text-ink-900">
            Home
          </Link>
          <ChevronRight className="size-3.5" />
          <span className="text-ink-700">{breadcrumb}</span>
        </nav>

        <p className="eyebrow mt-8">{eyebrow}</p>
        <h1 className="mt-4 max-w-3xl text-[clamp(1.75rem,6.4vw,2rem)] sm:text-[clamp(2rem,4.2vw,3.25rem)]">
          {title}
        </h1>
        {copy ? (
          <p className="mt-6 max-w-2xl text-[1.0625rem] leading-relaxed text-ink-500">{copy}</p>
        ) : null}
        {children}
      </div>
    </section>
  );
}
