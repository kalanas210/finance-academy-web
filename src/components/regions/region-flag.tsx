import Image from "next/image";
import { REGIONS, type RegionId } from "@/lib/regions";
import { cn } from "@/lib/utils";

/**
 * The marker beside a region's name.
 *
 * Three of the four are real flags, shipped as PNGs. "Rest of the world" has
 * none, so it gets a globe drawn inline rather than as another asset: Next's
 * image optimizer refuses SVG unless `dangerouslyAllowSVG` is set, which is
 * not a switch worth flipping for one icon, and inline means it can use the
 * theme's own colours and cost no request.
 *
 * Everything renders on the same rectangle at flag proportions, matching the
 * flags already on the contact page and in the footer. A circular crop looked
 * tidier but cut New Zealand and Australia down to two nearly identical blue
 * discs, which is the one distinction this control exists to make.
 *
 * Decorative in every current use: each sits beside its own text label, so it
 * is never the only carrier of meaning.
 */
export function RegionFlag({ id, className }: { id: RegionId; className?: string }) {
  const box = cn("h-3.5 w-5 shrink-0 rounded-[2px] ring-1 ring-ink-900/10", className);
  const flag = REGIONS[id].flag;

  if (!flag) {
    return (
      <svg
        viewBox="0 0 60 40"
        aria-hidden
        className={cn(box, "bg-pine-700")}
        fill="none"
        stroke="var(--color-canvas)"
        strokeWidth="2.4"
        strokeLinecap="round"
      >
        <circle cx="30" cy="20" r="13" />
        <path d="M30 7v26M17 20h26" />
        <path d="M30 7c4.4 3.7 6.6 8.1 6.6 13S34.4 29.3 30 33c-4.4-3.7-6.6-8.1-6.6-13S25.6 10.7 30 7Z" />
        <path d="M19.7 12.6c3 1.6 6.4 2.4 10.3 2.4s7.3-.8 10.3-2.4" />
        <path d="M19.7 27.4c3-1.6 6.4-2.4 10.3-2.4s7.3.8 10.3 2.4" />
      </svg>
    );
  }

  return (
    <Image
      src={flag}
      alt=""
      aria-hidden
      width={40}
      height={24}
      className={cn(box, "object-cover")}
    />
  );
}
