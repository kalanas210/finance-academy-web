"use client";

import { useState, useEffect, useRef } from "react";
import { journey } from "@/lib/content";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { ChevronLeft, ChevronRight } from "lucide-react";

export function Journey() {
  const [active, setActive] = useState(0);
  const [isHovered, setIsHovered] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<(HTMLDivElement | null)[]>([]);

  // Auto-play interval
  useEffect(() => {
    if (isHovered) return;
    const interval = setInterval(() => {
      setActive((prev) => (prev + 1) % journey.length);
    }, 4500);
    return () => clearInterval(interval);
  }, [isHovered]);

  // Sync scroll position when active index changes. Every real card,
  // including the first and last, has a genuine neighbour on both sides
  // (see the wrap-around clones below), so this always has room to
  // fully centre whichever one is active - no edge case, no clamping.
  useEffect(() => {
    if (scrollRef.current && cardRefs.current[active]) {
      const container = scrollRef.current;
      const card = cardRefs.current[active];

      // Calculate position to center the active card
      const containerWidth = container.clientWidth;
      const cardWidth = card.clientWidth;
      const scrollPosition = card.offsetLeft - (containerWidth / 2) + (cardWidth / 2);

      container.scrollTo({
        left: scrollPosition,
        behavior: "smooth"
      });
    }
  }, [active]);

  const handleNext = () => setActive((p) => (p + 1) % journey.length);
  const handlePrev = () => setActive((p) => (p - 1 + journey.length) % journey.length);

  /* The steps loop (there is no real "first" or "last" - step 6 is followed
     by step 1 again), so the row itself should read that way: step 6's own
     clone sits to the left of step 1, and step 1's own clone sits to the
     right of step 6. Without this, centring step 1 or step 6 would need
     blank space on one side (nothing to centre against), which is exactly
     the broken-looking gap this replaced. Clicking a clone jumps straight to
     the real card it stands in for. */
  const displayCards = [
    { ...journey[journey.length - 1], key: "clone-start", logicalIndex: journey.length - 1, isClone: true },
    ...journey.map((s, i) => ({ ...s, key: s.step, logicalIndex: i, isClone: false })),
    { ...journey[0], key: "clone-end", logicalIndex: 0, isClone: true },
  ];

  return (
    <section className="relative overflow-hidden bg-canvas py-20 lg:py-28">
      {/* Background gradients for modern glassmorphism feel */}
      <div className="absolute top-0 left-1/4 w-[500px] h-[500px] bg-accent-400/10 rounded-full blur-3xl pointer-events-none -translate-y-1/2" />
      <div className="absolute bottom-0 right-0 w-[600px] h-[600px] bg-brand-400/5 rounded-full blur-3xl pointer-events-none translate-y-1/3" />

      <div className="container-site relative z-10">
        <div className="flex flex-col lg:flex-row lg:items-center gap-12 lg:gap-8">
          
          {/* Left: Sticky Text (or side text on flex) */}
          <div className="w-full lg:w-1/3 shrink-0 flex flex-col justify-center">
            <p className="text-[0.95rem] font-semibold text-pine-700 uppercase tracking-wide">Student journey</p>
            <h2 className="mt-4 text-[clamp(2rem,4vw,3.2rem)] leading-[1.05] text-pine-950 font-semibold tracking-tight">
              Six steps to <br className="hidden lg:block"/>
              <span className="mark-lemon">academic success</span>
            </h2>
            <p className="mt-5 text-[1.0625rem] leading-relaxed text-ink-500 max-w-md">
              A clear, repeatable structure, so you always know what we are working on this week
              and why it matters for your exam.
            </p>
            <div className="mt-8 flex items-center gap-4">
              <ButtonLink href="/teachers" size="lg" className="w-max">
                Book a Session <Arrow />
              </ButtonLink>
              <div className="hidden lg:flex items-center gap-2 ml-4">
                <button onClick={handlePrev} className="p-2 rounded-full border border-line bg-white hover:bg-canvas transition-colors">
                  <ChevronLeft className="size-5 text-pine-900" />
                </button>
                <button onClick={handleNext} className="p-2 rounded-full border border-line bg-white hover:bg-canvas transition-colors">
                  <ChevronRight className="size-5 text-pine-900" />
                </button>
              </div>
            </div>
          </div>

          {/* Right: Horizontal Cards */}
          <div 
            className="w-full lg:w-2/3 relative lg:-mr-12"
            onMouseEnter={() => setIsHovered(true)}
            onMouseLeave={() => setIsHovered(false)}
          >
            {/* The carousel container */}
            <div 
              ref={scrollRef}
              className="flex gap-4 sm:gap-6 overflow-x-auto no-scrollbar snap-x snap-mandatory py-4 lg:py-8 -mx-4 px-4 sm:-mx-8 sm:px-8 lg:mx-0 lg:px-0"
            >
              {displayCards.map((s) => {
                const isActive = !s.isClone && s.logicalIndex === active;
                return (
                  <div
                    key={s.key}
                    ref={(el) => { if (!s.isClone) cardRefs.current[s.logicalIndex] = el; }}
                    onClick={() => setActive(s.logicalIndex)}
                    aria-hidden={s.isClone || undefined}
                    className={cn(
                      "snap-center shrink-0 w-[85vw] sm:w-[320px] lg:w-[340px] rounded-3xl p-6 sm:p-8 cursor-pointer border select-none",
                      "transition-[transform,background-color,border-color,box-shadow,opacity] duration-500 [transition-timing-function:cubic-bezier(0.16,1,0.3,1)]",
                      isActive
                        ? "-translate-y-2.5 scale-[1.06] bg-white/95 backdrop-blur-xl border-white/80 shadow-[var(--shadow-lift)]"
                        : "translate-y-0 scale-[0.96] bg-white/40 backdrop-blur-md border-white/30 shadow-[var(--shadow-card)] opacity-60 hover:opacity-100"
                    )}
                  >
                    <div className={cn(
                      "size-14 rounded-2xl flex items-center justify-center text-xl font-bold mb-6 transition-colors duration-500",
                      isActive ? "bg-accent-400 text-pine-950" : "bg-white/50 text-pine-800"
                    )}>
                      {s.step}
                    </div>
                    <h3 className={cn(
                      "text-[1.3rem] font-semibold transition-colors duration-500",
                      isActive ? "text-pine-950" : "text-pine-800"
                    )}>
                      {s.title}
                    </h3>
                    <p className="mt-3 text-[0.95rem] leading-relaxed text-ink-500">
                      {s.copy}
                    </p>
                  </div>
                );
              })}
            </div>
            
            {/* Mobile Controls */}
            <div className="flex lg:hidden justify-center items-center gap-4 mt-6">
              <button onClick={handlePrev} className="p-2 rounded-full border border-line bg-white hover:bg-canvas transition-colors">
                <ChevronLeft className="size-5 text-pine-900" />
              </button>
              <div className="flex gap-2">
                {journey.map((_, i) => (
                  <span key={i} className={cn("h-1.5 rounded-full transition-all duration-300", i === active ? "w-6 bg-accent-400" : "w-1.5 bg-line-strong")} />
                ))}
              </div>
              <button onClick={handleNext} className="p-2 rounded-full border border-line bg-white hover:bg-canvas transition-colors">
                <ChevronRight className="size-5 text-pine-900" />
              </button>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
