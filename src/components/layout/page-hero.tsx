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

/** Shared navy band at the top of every inner page, below the fixed header. */
export function PageHero({ eyebrow, title, copy, breadcrumb, children }: Props) {
  return (
    <section className="page-hero relative overflow-hidden bg-navy-900 pb-16 pt-[104px] lg:pb-20 lg:pt-[156px]">
      <div className="bg-grid absolute inset-0" />
      <div className="absolute inset-0 bg-[linear-gradient(90deg,rgba(4,16,38,.55),transparent_60%)]" />

      <div className="container-site relative">
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-[0.78rem] text-white/40">
          <Link href="/" className="transition-colors hover:text-white">
            Home
          </Link>
          <ChevronRight className="size-3.5" />
          <span className="text-white/70">{breadcrumb}</span>
        </nav>

        <span className="rule mt-8 block" />
        <p className="eyebrow eyebrow-onDark mt-5">{eyebrow}</p>
        <h1 className="mt-4 max-w-3xl text-[clamp(1.75rem,6.4vw,2rem)] text-white sm:text-[clamp(2rem,4.2vw,3.25rem)]">
          {title}
        </h1>
        {copy ? (
          <p className="mt-6 max-w-2xl text-[1.0625rem] leading-relaxed text-white/70">{copy}</p>
        ) : null}
        {children}
      </div>
    </section>
  );
}
