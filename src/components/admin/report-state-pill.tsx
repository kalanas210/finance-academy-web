import { Pill } from "@/components/ui/panel";
import { REPORT_STATE_LABELS, type ReportState } from "@/lib/reports";

/**
 * One report state, rendered the same way everywhere.
 *
 * Built like `StatusPill`, `BookingStatusPill` and `LessonStatusPill`: one tone
 * map, one component, one label export for prose. The queue, the detail page
 * and the dashboard all read the same row, and a queue saying "Author told"
 * beside a detail page saying something else is how a safeguarding conversation
 * starts on the wrong footing.
 *
 * The wording itself comes from `src/lib/reports.ts` rather than being spelled
 * again here, because the state machine already has to name the states in its
 * refusal messages ("a report that is taken down cannot be moved to kept") and
 * two lists of six words drift. That import makes this a server component by
 * consequence, which is correct: every surface that renders a report state is
 * one, and a client component reaching for this should fail loudly rather than
 * quietly pull the report writer into a browser bundle.
 *
 * There is no red in the tone map, by design. Lemon is "this wants a person",
 * pine is "it was dealt with", and muted is for everything simply over. A
 * report is not an alarm: this is a site for schoolchildren and their parents.
 */

const TONES: Record<ReportState, "neutral" | "ok" | "warn" | "muted"> = {
  received: "warn",
  author_notified: "neutral",
  awaiting_response: "neutral",
  takedown: "ok",
  kept: "muted",
  dismissed: "muted",
};

export function ReportStatePill({ state }: { state: ReportState }) {
  return <Pill tone={TONES[state]}>{REPORT_STATE_LABELS[state]}</Pill>;
}

/** The same wording, for a sentence rather than a pill. */
export function reportStateLabel(state: ReportState): string {
  return REPORT_STATE_LABELS[state];
}
