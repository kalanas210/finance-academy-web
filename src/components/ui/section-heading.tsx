import { cn } from "@/lib/utils";
import { Reveal } from "./reveal";
import type { ReactNode } from "react";

type Props = {
  eyebrow?: string;
  title: ReactNode;
  copy?: ReactNode;
  align?: "left" | "center";
  tone?: "light" | "dark";
  className?: string;
};

/** One heading treatment for the whole site: blue rule, caps eyebrow, title. */
export function SectionHeading({
  eyebrow,
  title,
  copy,
  align = "left",
  tone = "light",
  className,
}: Props) {
  const dark = tone === "dark";
  return (
    <Reveal className={cn("max-w-2xl", align === "center" && "mx-auto text-center", className)}>
      {eyebrow ? (
        <p
          className={cn(
            "eyebrow",
            align === "center" && "justify-center",
            dark && "eyebrow-onDark",
          )}
        >
          {eyebrow}
        </p>
      ) : null}
      <h2
        className={cn(
          "mt-3 text-[clamp(1.75rem,3.2vw,2.6rem)]",
          !eyebrow && "mt-0",
          dark && "text-white",
        )}
      >
        {title}
      </h2>
      {copy ? (
        <p
          className={cn(
            "mt-5 text-[1.0625rem] leading-relaxed",
            dark ? "text-white/70" : "text-ink-500",
          )}
        >
          {copy}
        </p>
      ) : null}
    </Reveal>
  );
}
