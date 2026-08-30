"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import { countdownLabel } from "@/components/lessons/lesson-timing";

/**
 * How long until the lesson room opens, and the thing that opens it.
 *
 * A student who lands on this page twenty minutes early sits and waits. Without
 * this component they would wait past the moment the door opened, because a
 * server-rendered page has no idea time has passed, and the only way in would
 * be to guess that a reload might help. So this ticks the wording along and,
 * once the moment arrives, refreshes the route so the server can hand back the
 * join card.
 *
 * Three details are load bearing.
 *
 * It is only ever rendered BEFORE the window opens, never beside a mounted
 * call. `router.refresh()` re-renders the server tree, and firing one while an
 * iframe is on screen risks remounting the room and dropping somebody out of a
 * lesson mid sentence. The page's own state machine is what guarantees this,
 * and it is the reason this component is not simply always present.
 *
 * The first paint uses `initialLabel`, computed on the server. Computing it
 * from `Date.now()` during the first client render instead would produce text
 * that differs from the server's by however long the response took, which React
 * reports as a hydration mismatch.
 *
 * And the clock is the SERVER'S, not the device's. The server is the only one
 * that decides whether the door is open, so a countdown driven by a device
 * whose clock is a few minutes out counts down to the wrong moment: run fast
 * and it burns its refreshes before the server agrees, run slow and it never
 * asks at all, and a student sits looking at a page that promised to open by
 * itself while their lesson runs without them. `serverNow` is read once at
 * mount, the difference is kept, and every reading below is corrected by it.
 */

export type LessonCountdownProps = {
  /** ISO UTC instant when this viewer's door opens. */
  opensAt: string;
  /** ISO UTC. What the server's clock said as it rendered this. */
  serverNow: string;
  /** The same wording the server rendered, so hydration has nothing to argue with. */
  initialLabel: string;
};

/** Frequent enough that "in 3 minutes" is honest, rare enough to be free. */
const TICK_MS = 15_000;

/**
 * How often we are willing to ask the server to look again, and for how long.
 *
 * The first refresh after the door opens is usually the only one needed. The
 * rest exist for the case where the server disagrees: a page cached for a
 * second or two, a clock we have corrected imperfectly, a render that raced the
 * boundary. Asking once a minute for ten minutes is quiet enough to be
 * invisible and stubborn enough to actually get somebody into their lesson,
 * and it is bounded so a page left open overnight cannot poll forever.
 */
const REFRESH_EVERY_MS = 60_000;
const MAX_REFRESHES = 10;

export function LessonCountdown({ opensAt, serverNow, initialLabel }: LessonCountdownProps) {
  const router = useRouter();
  const opensAtMs = Date.parse(opensAt);

  /* Null until mounted, which is what keeps the first render identical to the
     server's. */
  const [nowMs, setNowMs] = useState<number | null>(null);
  const refreshes = useRef(0);
  const lastRefreshAt = useRef(0);

  /* The device clock's error against the server's. Measured in the effect
     rather than during render, because a ref read during render is exactly the
     kind of thing that makes a component disagree with itself, and because the
     effect is also where "mounted" actually means something. */
  const skewRef = useRef(0);

  useEffect(() => {
    if (!Number.isFinite(opensAtMs)) return;

    const serverMs = Date.parse(serverNow);
    /* Includes however long the response spent in flight, so the correction
       leans a fraction EARLIER than the server's real clock. That is the safe
       direction: it costs a few seconds of extra waiting rather than a refresh
       that arrives before the server agrees the door is open. Zero when the
       instant is unreadable, which falls back to the plain device clock rather
       than freezing the countdown. */
    skewRef.current = Number.isFinite(serverMs) ? Date.now() - serverMs : 0;

    const tick = () => {
      const now = Date.now() - skewRef.current;
      setNowMs(now);

      if (now < opensAtMs) return;
      if (refreshes.current >= MAX_REFRESHES) return;
      if (now - lastRefreshAt.current < REFRESH_EVERY_MS && refreshes.current > 0) return;

      refreshes.current += 1;
      lastRefreshAt.current = now;
      router.refresh();
    };

    tick();
    const timer = window.setInterval(tick, TICK_MS);
    return () => window.clearInterval(timer);
    /* `serverNow` changes on every refresh the server answers, which re-measures
       the skew against a fresh reading rather than trusting one taken minutes
       ago on a device that may be drifting. */
  }, [opensAtMs, router, serverNow]);

  const open = nowMs !== null && nowMs >= opensAtMs;
  const label = nowMs === null ? initialLabel : countdownLabel(nowMs, opensAtMs);

  return (
    <>
      {/*
        Not a live region. `countdownLabel` changes every rounded minute, and a
        polite atomic region around this phrase alone would read "in eleven
        minutes" to a screen reader roughly once a minute for the whole wait,
        with nothing in the announcement saying what is in eleven minutes.
      */}
      <span>{label}</span>

      {/*
        The one transition worth interrupting somebody for, announced once and
        as a whole sentence. Empty until it happens, so nothing is read out
        while the page is simply counting.
      */}
      <span role="status" className="sr-only">
        {open ? "Your lesson room is open." : ""}
      </span>
    </>
  );
}
