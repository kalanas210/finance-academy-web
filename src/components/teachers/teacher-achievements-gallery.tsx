"use client";

import Image from "next/image";
import { BadgeCheck, ChevronLeft, ChevronRight, Expand, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

export type PublicTeacherAchievement = {
  id: string;
  title: string;
  issuer: string | null;
  year: number | null;
  description: string | null;
};

function imageUrl(id: string) {
  return `/api/teacher/achievements/${id}`;
}

export function TeacherAchievementsGallery({
  achievements,
}: {
  achievements: PublicTeacherAchievement[];
}) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLButtonElement>(null);
  const isOpen = activeIndex !== null;

  const close = useCallback(() => {
    setActiveIndex(null);
    requestAnimationFrame(() => returnFocusRef.current?.focus());
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusFrame = requestAnimationFrame(() => closeButtonRef.current?.focus());

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        close();
        return;
      }

      if (event.key === "ArrowLeft" && achievements.length > 1) {
        event.preventDefault();
        setActiveIndex((current) =>
          current === null ? null : (current - 1 + achievements.length) % achievements.length,
        );
        return;
      }

      if (event.key === "ArrowRight" && achievements.length > 1) {
        event.preventDefault();
        setActiveIndex((current) =>
          current === null ? null : (current + 1) % achievements.length,
        );
        return;
      }

      if (event.key !== "Tab" || !dialogRef.current) return;

      const focusable = Array.from(
        dialogRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
        ),
      );
      const first = focusable[0];
      const last = focusable.at(-1);
      if (!first || !last) return;

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown);
    return () => {
      cancelAnimationFrame(focusFrame);
      document.body.style.overflow = previousOverflow;
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [achievements.length, close, isOpen]);

  if (!achievements.length) return null;

  const active = activeIndex === null ? null : achievements[activeIndex];

  function open(index: number, trigger: HTMLButtonElement) {
    returnFocusRef.current = trigger;
    setActiveIndex(index);
  }

  function showPrevious() {
    setActiveIndex((current) =>
      current === null ? null : (current - 1 + achievements.length) % achievements.length,
    );
  }

  function showNext() {
    setActiveIndex((current) =>
      current === null ? null : (current + 1) % achievements.length,
    );
  }

  return (
    <>
      <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {achievements.map((achievement, index) => {
          const details = [achievement.issuer, achievement.year].filter(Boolean).join(" · ");

          return (
            <article
              key={achievement.id}
              className="group overflow-hidden rounded-xl border border-line bg-white shadow-[var(--shadow-card)] transition duration-300 hover:-translate-y-0.5 hover:border-line-strong hover:shadow-[var(--shadow-lift)]"
            >
              <button
                type="button"
                onClick={(event) => open(index, event.currentTarget)}
                aria-label={`View ${achievement.title}`}
                className="relative block aspect-[4/3] w-full overflow-hidden bg-canvas-2"
              >
                <Image
                  src={imageUrl(achievement.id)}
                  alt=""
                  fill
                  sizes="(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 33vw"
                  className="object-contain p-5 transition duration-500 group-hover:scale-[1.025]"
                  unoptimized
                />
                <span className="absolute right-3 top-3 inline-flex size-9 items-center justify-center rounded-md border border-line bg-white/95 text-pine-800 shadow-sm">
                  <Expand className="size-4" aria-hidden />
                </span>
              </button>

              <div className="border-t border-line p-5">
                <div className="flex items-start justify-between gap-4">
                  <h3 className="text-[1rem] font-semibold leading-snug text-pine-950">
                    {achievement.title}
                  </h3>
                  <span className="inline-flex shrink-0 items-center gap-1 text-[0.72rem] font-semibold text-brand-700">
                    <BadgeCheck className="size-4" aria-hidden />
                    Reviewed
                  </span>
                </div>
                {details ? <p className="mt-2 text-[0.82rem] text-ink-500">{details}</p> : null}
                {achievement.description ? (
                  <p className="mt-3 line-clamp-3 text-[0.88rem] leading-relaxed text-ink-700">
                    {achievement.description}
                  </p>
                ) : null}
              </div>
            </article>
          );
        })}
      </div>

      {active ? (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center bg-pine-950/90 p-4 sm:p-8"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="achievement-dialog-title"
            aria-describedby={active.description ? "achievement-dialog-description" : undefined}
            className="relative flex max-h-[calc(100svh-2rem)] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-white/15 bg-canvas shadow-[var(--shadow-pop)] sm:max-h-[calc(100svh-4rem)]"
          >
            <div className="flex items-start justify-between gap-6 border-b border-line bg-white px-5 py-4 sm:px-6">
              <div>
                <div className="flex items-center gap-2 text-[0.78rem] font-semibold text-brand-700">
                  <BadgeCheck className="size-4" aria-hidden />
                  Reviewed profile item
                </div>
                <h2 id="achievement-dialog-title" className="mt-1.5 text-[1.1rem] text-pine-950">
                  {active.title}
                </h2>
                {active.issuer || active.year ? (
                  <p className="mt-1 text-[0.82rem] text-ink-500">
                    {[active.issuer, active.year].filter(Boolean).join(" · ")}
                  </p>
                ) : null}
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                onClick={close}
                aria-label="Close achievement viewer"
                className="inline-flex size-11 shrink-0 items-center justify-center rounded-md border border-line-strong bg-canvas text-pine-900 transition hover:bg-canvas-2"
              >
                <X className="size-5" aria-hidden />
              </button>
            </div>

            <div className="relative min-h-0 flex-1 bg-canvas-2 p-4 sm:p-8">
              <div className="relative h-full min-h-[45svh] w-full">
                <Image
                  src={imageUrl(active.id)}
                  alt={active.title}
                  fill
                  sizes="100vw"
                  className="object-contain"
                  unoptimized
                />
              </div>

              {achievements.length > 1 ? (
                <>
                  <button
                    type="button"
                    onClick={showPrevious}
                    aria-label="View previous achievement"
                    className="absolute left-3 top-1/2 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-md border border-line-strong bg-white/95 text-pine-900 shadow-md transition hover:bg-white sm:left-6"
                  >
                    <ChevronLeft className="size-5" aria-hidden />
                  </button>
                  <button
                    type="button"
                    onClick={showNext}
                    aria-label="View next achievement"
                    className="absolute right-3 top-1/2 inline-flex size-11 -translate-y-1/2 items-center justify-center rounded-md border border-line-strong bg-white/95 text-pine-900 shadow-md transition hover:bg-white sm:right-6"
                  >
                    <ChevronRight className="size-5" aria-hidden />
                  </button>
                </>
              ) : null}
            </div>

            {active.description ? (
              <p
                id="achievement-dialog-description"
                className="border-t border-line bg-white px-5 py-4 text-[0.88rem] leading-relaxed text-ink-700 sm:px-6"
              >
                {active.description}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
    </>
  );
}
