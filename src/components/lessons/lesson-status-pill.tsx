import { Pill } from "@/components/ui/panel";
import type { LessonSessionStatusValue } from "@/lib/lessons/queries";

/**
 * One lesson status, rendered the same way everywhere.
 *
 * Built exactly like `BookingStatusPill`: one label map, one tone map, one
 * component. The student's lesson page and the admin lessons list read the same
 * column, and a student told "Finished" while an admin reads something else is
 * how a support conversation starts.
 *
 * Note that nothing in S5 writes `live`. The retention sweep is the only writer
 * of `completed`, and `scheduled` covers a lesson that is happening right now,
 * so `live` is here because the enum has it, not because anything produces it
 * yet. It still needs a label, because a hand-set row would otherwise render
 * blank.
 */

const LABELS: Record<LessonSessionStatusValue, string> = {
  scheduled: "Scheduled",
  live: "In progress",
  completed: "Finished",
  cancelled: "Cancelled",
};

const TONES: Record<LessonSessionStatusValue, "neutral" | "ok" | "warn" | "muted"> = {
  scheduled: "ok",
  live: "ok",
  completed: "neutral",
  cancelled: "muted",
};

export function LessonStatusPill({ status }: { status: LessonSessionStatusValue }) {
  return <Pill tone={TONES[status]}>{LABELS[status]}</Pill>;
}

/** The same wording, for a sentence rather than a pill. */
export function lessonStatusLabel(status: LessonSessionStatusValue): string {
  return LABELS[status];
}
