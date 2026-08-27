import { Pill } from "@/components/ui/panel";
import type { BookingStatusValue } from "@/lib/booking/policy";

/**
 * One booking status, rendered the same way everywhere.
 *
 * The student's list, the student's detail page and the teacher's schedule all
 * read a row from the same table, and a student told "Confirmed" while their
 * teacher reads something else is how a support conversation starts. Built the
 * way `StatusPill` is for exactly that reason: one map, one component.
 *
 * The tones follow the palette's own logic. Pine for a lesson that is going
 * ahead, lemon for something that wants a person's attention, and the quiet
 * muted grey for everything that is simply over.
 */

const LABELS: Record<BookingStatusValue, string> = {
  pending: "Waiting on payment",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
  completed: "Finished",
  no_show: "Nobody joined",
  refunded: "Refunded",
};

const TONES: Record<BookingStatusValue, "neutral" | "ok" | "warn" | "muted"> = {
  pending: "warn",
  confirmed: "ok",
  cancelled: "muted",
  completed: "neutral",
  no_show: "warn",
  refunded: "muted",
};

export function BookingStatusPill({ status }: { status: BookingStatusValue }) {
  return <Pill tone={TONES[status]}>{LABELS[status]}</Pill>;
}

/** The same wording, for a sentence rather than a pill. */
export function bookingStatusLabel(status: BookingStatusValue): string {
  return LABELS[status];
}
