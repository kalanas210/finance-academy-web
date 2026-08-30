/**
 * How long until something, in words.
 *
 * Pure, and deliberately so: the lesson page renders the first value on the
 * server and the countdown component recomputes it in the browser, and the two
 * have to agree to the letter or hydration reports a mismatch on a page a
 * student is about to sit an hour of tuition in front of. One function, two
 * runtimes, exactly like `src/lib/booking/timezones.ts`. No "server-only", no
 * next/*, no database.
 *
 * It says nothing about clocks or zones on purpose. A duration is the same
 * duration in Colombo and in Auckland, so this is the one piece of time on the
 * page that does not need a zone, and it is the only piece that may safely be
 * computed against the reader's own device clock.
 */

const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

function plural(n: number, word: string): string {
  return `${n} ${n === 1 ? word : `${word}s`}`;
}

/**
 * "in 12 minutes", "in 1 hour 30 minutes", "in 3 days", "now".
 *
 * Deliberately vague at the top end and exact at the bottom. Nobody waiting
 * three days needs the minutes, and somebody waiting twelve minutes very much
 * does. It never reads as a negative: a target that has passed is "now",
 * because the caller only renders this while it is still ahead.
 */
export function countdownLabel(fromMs: number, toMs: number): string {
  const remaining = toMs - fromMs;

  if (!Number.isFinite(remaining) || remaining <= 0) return "now";
  if (remaining < MINUTE) return "in under a minute";

  if (remaining < HOUR) return `in ${plural(Math.round(remaining / MINUTE), "minute")}`;

  if (remaining < DAY) {
    const hours = Math.floor(remaining / HOUR);
    /* The leftover minutes, rounded. Kept separate rather than rounding the
       whole thing to hours, so an hour and a half does not read as "about 2
       hours" to somebody who is watching the clock. */
    const minutes = Math.round((remaining % HOUR) / MINUTE);
    if (minutes === 0) return `in ${plural(hours, "hour")}`;
    if (minutes === 60) return `in ${plural(hours + 1, "hour")}`;
    return `in ${plural(hours, "hour")} ${plural(minutes, "minute")}`;
  }

  return `in ${plural(Math.round(remaining / DAY), "day")}`;
}
