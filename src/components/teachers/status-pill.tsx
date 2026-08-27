import { Pill } from "@/components/ui/panel";
import { STATUS_LABELS, type TeacherStatus } from "@/lib/teachers";

/**
 * One status, rendered the same way everywhere.
 *
 * The applicant sees it on their own page and the admin sees it in the queue,
 * and the two must agree, because a teacher reading "Under review" while the
 * queue says something else is how a support conversation starts.
 */
export function StatusPill({ status }: { status: TeacherStatus }) {
  const tone =
    status === "approved"
      ? "ok"
      : status === "needs_info"
        ? "warn"
        : status === "rejected" || status === "draft"
          ? "muted"
          : "neutral";

  return <Pill tone={tone}>{STATUS_LABELS[status]}</Pill>;
}
