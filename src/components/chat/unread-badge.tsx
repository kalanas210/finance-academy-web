import { cn } from "@/lib/utils";

/**
 * How many messages are waiting for this reader.
 *
 * There was no badge component in this codebase before S6, and the guardrail is
 * that there must not now be a fifth pill vocabulary sitting beside `Pill`,
 * `BookingStatusPill`, `LessonStatusPill` and `StatusPill`. So this is `Pill`'s
 * own `warn` tone, token for token: the same lemon border, the same lemon wash,
 * the same radius and weight. It is a separate component rather than a literal
 * `<Pill>` for two reasons, and both are about being a number rather than a
 * word:
 *
 *  - it needs a `className`, because the nav positions it and `Pill` takes none;
 *  - it needs a minimum width, or a badge reading "1" and a badge reading "12"
 *    are different sizes and the nav twitches every time one arrives.
 *
 * Lemon and not red. The palette has no red on purpose, and an unread message
 * from your tutor is not an alarm.
 */

export type UnreadBadgeProps = {
  count: number;
  className?: string;
};

export function UnreadBadge({ count, className }: UnreadBadgeProps) {
  /* Nothing waiting is nothing to say. Callers can pass a raw count without
     guarding it themselves, which is what keeps the three surfaces that render
     this from each inventing their own test. */
  if (count <= 0) return null;

  return (
    <span
      /* The digits are decoration once the label is read out, so the label
         carries the whole meaning and the text is hidden from assistive tech.
         "3" on its own in a nav tells a screen reader reader nothing. */
      aria-label={count === 1 ? "1 unread message" : `${count} unread messages`}
      className={cn(
        "inline-flex min-w-[1.5rem] items-center justify-center rounded-[5px] border border-accent-200 bg-accent-50 px-1.5 py-0.5 text-[0.7rem] font-semibold text-accent-600",
        className,
      )}
    >
      <span aria-hidden>{count > 99 ? "99+" : count}</span>
    </span>
  );
}
