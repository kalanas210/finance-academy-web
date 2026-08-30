"use client";

import { useEffect, useRef, useState } from "react";
import { Video } from "lucide-react";

import { Button } from "@/components/ui/button";
import { isValidTimezone, timezoneLabel, zonedTimeLabel } from "@/lib/booking/timezones";

/**
 * The lesson itself, embedded.
 *
 * Client, for exactly one reason: the room is not mounted until somebody says
 * so. An iframe pointed at Whereby starts asking for a camera and a microphone
 * the moment it loads, and a page that does that on arrival would have a
 * thirteen year old's webcam light come on because they opened a link to check
 * what time their lesson was. So this renders a card first, and the frame only
 * after a deliberate press.
 *
 * The url handed in already carries this viewer's join metadata and display
 * name, added per person at render time by `roomUrlForViewer`. This component
 * never builds a url, never decides which door anybody gets, and must never be
 * rendered with a simulated one: the page checks `isSimulatedRoom` first and
 * shows a labelled placeholder instead, because the simulated address is on the
 * reserved `.invalid` domain and would sit there as a frame that cannot resolve.
 */

export type LessonRoomProps = {
  /**
   * The framed copy. The same room, with Whereby's `embed` flag on it, built
   * on the server by `embedRoomUrl`. Whereby will not run in embedded mode
   * without it, and the way it declines is to load a page with no lesson in
   * it, so this is not interchangeable with `joinUrl`.
   */
  embedUrl: string;
  /** Already carries this viewer's metadata and display name. */
  joinUrl: string;
  teacherName: string;
  /** ISO UTC. */
  startsAt: string;
  endsAt: string;
  /** IANA zone the times read in. */
  timezone: string;
};

/**
 * What the frame is allowed to do.
 *
 * Every entry earns its place: camera and microphone are the lesson, screen
 * sharing is how a teacher shows working, autoplay is how the other person's
 * video starts without a second click, and fullscreen is what a student on a
 * laptop reaches for when a worked example is on screen. Nothing beyond these
 * is granted, and the frame is same-origin to nothing of ours.
 */
const FRAME_PERMISSIONS = "camera; microphone; fullscreen; speaker; display-capture; autoplay";

export function LessonRoom({
  embedUrl,
  joinUrl,
  teacherName,
  startsAt,
  endsAt,
  timezone,
}: LessonRoomProps) {
  const [joined, setJoined] = useState(false);
  const [loaded, setLoaded] = useState(false);

  /* Pressing the button unmounts the button. React does not move focus when a
     focused element disappears, so without this a student who joined from the
     keyboard is dropped to <body> at the single most important moment on the
     site, and has to tab back through the header and the breadcrumb to reach
     the call. The frame's wrapper takes the focus instead, which also puts a
     screen reader inside the region that just appeared. */
  const frameRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (joined) frameRef.current?.focus();
  }, [joined]);

  const zone = isValidTimezone(timezone) ? timezone : "UTC";
  const range = `${zonedTimeLabel(new Date(startsAt), zone)} to ${zonedTimeLabel(new Date(endsAt), zone)}`;

  if (!joined) {
    return (
      <div className="rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] sm:p-8">
        <div className="flex items-start gap-4">
          <span className="mt-0.5 flex size-10 shrink-0 items-center justify-center rounded-[8px] bg-brand-50 text-brand-600">
            <Video className="size-5" />
          </span>
          <div>
            <h2 className="text-[1.125rem]">Your lesson room is open</h2>
            <p className="mt-2 text-[0.9375rem] leading-relaxed text-ink-700">
              {`${range} with ${teacherName}. Times shown in ${timezoneLabel(zone)}.`}
            </p>
          </div>
        </div>

        <Button type="button" size="md" className="mt-6 w-full" onClick={() => setJoined(true)}>
          Join the lesson
        </Button>

        <p className="mt-4 text-[0.85rem] leading-relaxed text-ink-500">
          Your browser will ask to use your camera and microphone once you are in. Nothing is
          switched on before you press this, and you can join with your camera off if you would
          rather.
        </p>
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-line bg-white p-3 shadow-[var(--shadow-card)] sm:p-4">
      {/* A fixed ratio with a floor under it: sixteen by nine on a laptop, and
          on a narrow phone a minimum height so the call does not collapse into
          a letterbox nobody can see a face in. The box is sized before the
          frame loads, so nothing on the page moves when it does. */}
      <div
        ref={frameRef}
        /* Focusable by script but not in the tab order: it exists to catch the
           focus the vanished button was holding, not to add a stop of its own
           in front of the call. */
        tabIndex={-1}
        role="group"
        aria-label="Lesson room"
        className="relative aspect-video min-h-[380px] w-full overflow-hidden rounded-2xl bg-canvas-2 outline-none"
      >
        <iframe
          src={embedUrl}
          title="Lesson room"
          allow={FRAME_PERMISSIONS}
          allowFullScreen
          onLoad={() => setLoaded(true)}
          className="h-full w-full rounded-2xl border border-line"
        />

        {!loaded ? (
          /* Pointer events off, so a frame that has loaded without ever firing
             onLoad cannot be left sitting behind a pane nobody can click. */
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center">
            {/* Announced, because pressing the button replaced the whole card
                and a screen reader would otherwise hear nothing at all after
                activating it. */}
            <p role="status" className="text-[0.9rem] text-ink-500">
              Connecting to the lesson room.
            </p>
          </div>
        ) : null}
      </div>

      <p className="mt-3 px-1 text-[0.8rem] leading-relaxed text-ink-400">
        If the room does not appear, some school and office networks block embedded video. You can{" "}
        <a
          href={joinUrl}
          target="_blank"
          rel="noreferrer"
          className="font-semibold text-brand-700 underline-offset-4 hover:underline"
        >
          open it in a new tab
        </a>{" "}
        instead. It is the same room, and it is still recorded.
      </p>
    </div>
  );
}
