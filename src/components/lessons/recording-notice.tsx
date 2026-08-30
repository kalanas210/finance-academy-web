import { Video } from "lucide-react";

import { Notice } from "@/components/ui/panel";
import { RECORDING_RETENTION_DAYS } from "@/lib/whereby";

/**
 * The permanent "this lesson is recorded" notice.
 *
 * A locked decision, and the reason it is a component rather than a paragraph:
 * it appears in every single state of the lesson page, including the ones where
 * there is nothing to join. A student who opens the page an hour early, one who
 * is waiting on a parent's approval, and one reading it the day afterwards all
 * see the same sentences. Recording is automatic and nobody in the call can
 * switch it off, so the one thing we owe everybody is that it is never a
 * surprise.
 *
 * It quotes `RECORDING_RETENTION_DAYS` rather than the number 30, so the notice
 * and the sweep that actually deletes the file cannot drift apart.
 *
 * Info rather than warn. This is how the lesson works, not a problem, and the
 * palette has no red precisely because an alarm colour would be doing more work
 * than any of these messages deserve.
 */
export function RecordingNotice({ className }: { className?: string }) {
  return (
    <div className={className}>
      <Notice tone="info" icon={Video} title="This lesson is recorded">
        <p>
          Every lesson is recorded automatically, for the safety of everyone in it. Recording starts
          on its own when the first person arrives, so there is nothing to switch on and nothing to
          forget.
        </p>
        <p className="mt-3">
          The recording is kept for {RECORDING_RETENTION_DAYS} days and then deleted. Only our admin
          team can watch it, and every viewing is logged against the person who watched.
        </p>
      </Notice>
    </div>
  );
}
