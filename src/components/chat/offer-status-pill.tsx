import { Pill } from "@/components/ui/panel";
import type { OfferStatus } from "@/lib/chat/offers";

/**
 * One offer status, rendered the same way on both sides of the thread.
 *
 * Built the way `BookingStatusPill`, `LessonStatusPill` and `StatusPill` are:
 * one label map, one tone map, one component, and one label export for prose.
 * The reason is the same one written on the booking pill, and it applies twice
 * over here because real money hangs off it: a student reading "Accepted" while
 * their teacher reads something else is how a support conversation starts.
 *
 * The wording is deliberately viewer-neutral. This pill does not know whether
 * it is being read by the teacher who sent the plan or the student who was
 * offered it, so "Waiting for an answer" is true for both, where "Waiting on
 * you" would be a lie to one of them.
 *
 * `OfferStatus` is a type-only import, so nothing from the `server-only` module
 * it lives in reaches the browser bundle.
 */

const LABELS: Record<OfferStatus, string> = {
  sent: "Waiting for an answer",
  accepted: "Accepted",
  declined: "Declined",
  expired: "Expired",
  withdrawn: "Taken back",
};

/**
 * Lemon while a decision is outstanding, pine once it is going ahead, and the
 * quiet muted grey for everything that is simply over. There is no red in this
 * palette by design: a declined plan is a normal thing to happen between a
 * student and a teacher, not an alarm.
 */
const TONES: Record<OfferStatus, "neutral" | "ok" | "warn" | "muted"> = {
  sent: "warn",
  accepted: "ok",
  declined: "muted",
  expired: "muted",
  withdrawn: "muted",
};

export type OfferStatusPillProps = { status: OfferStatus };

export function OfferStatusPill({ status }: OfferStatusPillProps) {
  return <Pill tone={TONES[status]}>{LABELS[status]}</Pill>;
}

/** The same wording, for a sentence rather than a pill. */
export function offerStatusLabel(status: OfferStatus): string {
  return LABELS[status];
}
