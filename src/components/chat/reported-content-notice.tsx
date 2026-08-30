import Link from "next/link";
import { ShieldAlert } from "lucide-react";

import { Notice } from "@/components/ui/panel";
import { openReportsAgainst } from "@/lib/chat/queries";
import { REPORT_TARGET_LABELS, type ReportTarget } from "@/lib/reports";

/**
 * "Something you posted has been reported", on the account and teacher landings.
 *
 * The in-app half of the HDCA workflow's notify step. The locked decision says
 * the author is told within 48 hours and then has 48 hours to answer, and an
 * email alone does not discharge that: an email can be filtered, sent to an
 * address somebody has stopped reading, or simply lost, and the consequence of
 * it going astray is that a person's content is taken down while they believe
 * nobody ever asked them about it. The platform they are actually using has to
 * say so too.
 *
 * Rendered on both landings on purpose. `reports.target_user_id` is a user, not
 * a role: a report about a message names its sender, who may be either side of a
 * conversation, and a report about a profile or a gig names a teacher. Somebody
 * who holds both roles would otherwise have to guess which of their two homes
 * the notice was hiding on.
 *
 * Only the two states in which an admin has genuinely notified the author reach
 * here; `openReportsAgainst` explains why a `received` report deliberately does
 * not. It renders nothing at all when there is nothing to say, so both callers
 * can mount it unconditionally.
 *
 * What it does NOT say: who reported them, or what was written in the report.
 * The reporter is frequently the only other person in the conversation, so
 * naming them would turn a safeguarding tool into a way of finding out who
 * complained, which is exactly how a child stops reporting things.
 */
export async function ReportedContentNotice({ userId }: { userId: string }) {
  const open = await openReportsAgainst(userId);
  if (open.length === 0) return null;

  /* The soonest deadline is the one that matters; the rest are named by count.
     `openReportsAgainst` returns them ordered by `responseDueAt`, nulls last. */
  const due = open.find((report) => report.responseDueAt)?.responseDueAt ?? null;

  return (
    <Notice
      tone="warn"
      icon={ShieldAlert}
      title={
        open.length === 1
          ? "Something you posted has been reported"
          : `${open.length} things you posted have been reported`
      }
    >
      <p>
        {open.length === 1
          ? `A ${targetWord(open[0].targetType)} of yours is being looked at by our team.`
          : "Some of what you have posted is being looked at by our team."}{" "}
        You are welcome to reply and tell us anything we should know before a decision is made.
      </p>
      {due ? (
        <p className="mt-3">
          We would like to hear from you by <strong>{utcLabel(due)}</strong>. If we do not, we will
          decide with what we have.
        </p>
      ) : null}
      <p className="mt-3">
        Get in touch through the{" "}
        <Link
          href="/contact"
          className="font-semibold text-brand-700 underline-offset-4 hover:underline"
        >
          contact page
        </Link>{" "}
        and mention that you have had this notice.
      </p>
    </Notice>
  );
}

/** "message", "lesson", "profile", "gig", lowercased for mid-sentence use. */
function targetWord(targetType: string): string {
  const label = REPORT_TARGET_LABELS[targetType as ReportTarget];
  return label ? label.toLowerCase() : "post";
}

/**
 * The deadline, in UTC and saying so.
 *
 * Every other report timestamp on this platform renders in UTC with the letters
 * spelled out, for the reason the admin screens do it: a safeguarding deadline
 * read in the wrong zone by five and a half hours is a person who answered late
 * and did not know it. The reader here is being asked to act by a moment, so the
 * moment has to be unambiguous.
 */
function utcLabel(iso: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;

  return `${new Intl.DateTimeFormat("en-NZ", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(at)} UTC`;
}
