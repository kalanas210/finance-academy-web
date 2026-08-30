"use client";

import type { ReactNode } from "react";
import { ShieldAlert } from "lucide-react";

import { bookingTimeLabel } from "@/components/bookings/booking-list";
import { Pill } from "@/components/ui/panel";
import type { ChatViewerRole } from "@/lib/chat/access";
import type { ThreadMessage } from "@/lib/chat/queries";
import { BLOCKED_MESSAGE_SHORT, describeMatches } from "@/lib/content-filter";
import { cn } from "@/lib/utils";

/**
 * One message in a thread.
 *
 * ── Which clock ──────────────────────────────────────────────────────────────
 *
 * The time comes from `bookingTimeLabel`, in the thread's own zone, which is
 * the zone the lessons in this conversation are booked in. Not the browser's:
 * a teacher in Colombo reading a student in Auckland must see the same clock
 * face the student does, or the two of them will agree a time that means two
 * different instants. The thread names the zone underneath the log.
 *
 * The only relative label is "Just now", and it is measured against
 * `serverNow` rather than the device clock, so a laptop whose clock is an hour
 * out cannot decide what "just" means. It does not tick: the thread re-fetches
 * with a fresh `serverNow` on every event, and a message that reads "Just now"
 * for two minutes on a silent thread is a smaller lie than a timer that fires
 * on every bubble on screen.
 *
 * ── Blocked messages ─────────────────────────────────────────────────────────
 *
 * A blocked body reaches this component in exactly two cases, both decided in
 * the query and never here: the viewer wrote it, or the viewer is an admin.
 * `threadForViewer` filters the rest out in SQL rather than trusting a
 * component to remember, because a component that forgets is a child reading
 * contact details an adult sent them. What this file does is make the state
 * legible: lemon, not red, and worded as "not delivered" rather than as an
 * accusation.
 */

export type MessageBubbleProps = {
  message: ThreadMessage;
  timezone: string;
  serverNow: string;
  /** The viewer's role, so an admin sees held-back bodies labelled. */
  role: ChatViewerRole;
  /** Rendered in the bubble's footer. Pass <ReportControl> here. */
  action?: ReactNode;
};

/** Under this and the bubble says "Just now" instead of a clock time. */
const JUST_NOW_MS = 60_000;

export function MessageBubble({ message, timezone, serverNow, role, action }: MessageBubbleProps) {
  const sentAt = new Date(message.createdAt);
  const timeLabel = clockLabel(sentAt, serverNow, timezone);

  /* A system line is the platform speaking, not a person: the summary posted
     when a student asks for a custom plan, for instance. It gets no bubble and
     no side, because it belongs to neither of them. */
  if (message.senderRole === "system") {
    return (
      <li className="py-1 text-center">
        <p className="mx-auto max-w-xl text-[0.82rem] leading-relaxed text-ink-400">
          {message.body}
        </p>
        <p className="mt-1 text-[0.72rem] text-ink-300">{timeLabel}</p>
      </li>
    );
  }

  /* An admin is reading somebody else's conversation, so `mine` is false on
     every message and alignment alone would flatten the two sides into one
     column. Sender role stands in: student left, teacher right, the same shape
     the participants themselves see. */
  const alignRight = message.mine || (role === "admin" && message.senderRole === "teacher");

  return (
    <li className={cn("flex", alignRight ? "justify-end" : "justify-start")}>
      <div className={cn("max-w-[min(36rem,90%)]", alignRight && "text-right")}>
        <div
          className={cn(
            "rounded-xl border px-4 py-3 text-left",
            message.blocked
              ? "border-accent-200 bg-accent-50"
              : message.mine
                ? "border-brand-200 bg-brand-50"
                : "border-line bg-canvas",
          )}
        >
          {/* Named on every incoming message. In a two-person thread the
              alignment already says which side it came from, but an admin sees
              no "mine" at all and a name is the only thing telling the two
              apart. */}
          {!message.mine ? (
            <p className="mb-1.5 text-[0.78rem] font-semibold text-ink-700">{message.senderName}</p>
          ) : null}

          {/* `whitespace-pre-wrap` keeps the line breaks somebody typed, and
              `break-words` stops an unbroken hundred-character string from
              pushing the thread sideways on a phone. */}
          <p className="whitespace-pre-wrap break-words text-[0.9375rem] leading-relaxed text-ink-900">
            {message.body}
          </p>

          {message.blocked ? (
            <div className="mt-3 border-t border-accent-200 pt-3">
              <Pill tone="warn">
                <ShieldAlert className="size-3.5" /> Not delivered
              </Pill>
              <p className="mt-2 text-[0.8rem] leading-relaxed text-ink-700">
                {role === "admin"
                  ? `Held back automatically. The filter matched ${describeMatches(message.filterMatches)}.`
                  : BLOCKED_MESSAGE_SHORT}
              </p>
            </div>
          ) : null}
        </div>

        <div
          className={cn(
            "mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1",
            alignRight ? "justify-end" : "justify-start",
          )}
        >
          <time dateTime={message.createdAt} className="text-[0.72rem] text-ink-400">
            {timeLabel}
          </time>
          {action}
        </div>
      </div>
    </li>
  );
}

/** "Just now", or the clock face in the thread's zone. */
function clockLabel(sentAt: Date, serverNow: string, timezone: string): string {
  const now = Date.parse(serverNow);
  if (Number.isFinite(now) && now - sentAt.getTime() < JUST_NOW_MS) return "Just now";
  return bookingTimeLabel(sentAt, timezone);
}
