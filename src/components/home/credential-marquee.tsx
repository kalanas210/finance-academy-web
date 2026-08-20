import { credentials } from "@/lib/content";

/**
 * Seamless credential ticker that bridges the hero into the light canvas.
 * Two identical tracks sit side by side and the pair scrolls exactly -50%,
 * so the loop point lands on the start of the copy, no visible jump.
 */
export function CredentialMarquee() {
  return (
    <div className="relative border-y border-white/8 bg-navy-950 py-5">
      <div className="flex overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_8%,#000_92%,transparent)]">
        <div className="animate-marquee flex w-max shrink-0">
          <Track />
          <Track />
        </div>
      </div>
    </div>
  );
}

function Track() {
  return (
    <ul aria-hidden className="flex shrink-0 items-center">
      {credentials.map((c) => (
        <li
          key={c}
          className="flex shrink-0 items-center gap-3 whitespace-nowrap pr-12 text-[0.8rem] font-medium uppercase tracking-[0.14em] text-white/55"
        >
          <span className="size-1.5 rotate-45 bg-accent-400/70" />
          {c}
        </li>
      ))}
    </ul>
  );
}
