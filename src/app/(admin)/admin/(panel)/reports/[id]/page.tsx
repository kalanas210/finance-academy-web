import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, Hourglass, ShieldAlert } from "lucide-react";

import {
  ReportDecisionForm,
  type ReportDecisionOption,
} from "@/components/admin/report-decision-form";
import { ReportStatePill } from "@/components/admin/report-state-pill";
import { Empty, Notice, Panel, Pill, Row, Rows } from "@/components/ui/panel";
import { requireAdmin } from "@/lib/admin-session";
import { reportDetail } from "@/lib/chat/admin-queries";
import { describeMatches } from "@/lib/content-filter";
import {
  isNotifyOverdue,
  isReportOverdue,
  notifyDeadline,
  REPORT_NOTIFY_WITHIN_HOURS,
  REPORT_RESPONSE_WINDOW_HOURS,
  REPORT_STATE_COPY,
  REPORT_TARGET_LABELS,
  REPORT_TRANSITIONS,
  reportReasonLabel,
  type ReportState,
} from "@/lib/reports";

/**
 * One report, and the workflow that runs it.
 *
 * The reader is here for one of two reasons: to see what was actually said, or
 * to move the report along. So the reported content and the history sit in the
 * main column where they are read, and the decision sits in the aside where it
 * is acted on, exactly as the lesson detail page splits its own two jobs.
 *
 * The reported message body IS rendered here, blocked or not. That is the only
 * place in the whole application a held-back body is shown to anybody but its
 * sender, and it is the reason the privacy page says out loud that admins can
 * read conversations: a moderator who cannot see what was reported cannot
 * moderate it.
 *
 * Every timestamp is UTC and says so. See the note on `formatDateTime` below.
 */

export const metadata: Metadata = { title: "Report" };

/**
 * What each choice does, written as an instruction rather than a description.
 *
 * Deliberately not `REPORT_STATE_COPY`, which says what a state means once you
 * are in it. These say what will happen if you press the button, which is a
 * different sentence for the same six words, and an admin about to email a
 * fifteen year old needs the second one.
 */
const NEXT_COPY: Record<ReportState, { label: string; copy: string; emails?: boolean }> = {
  received: {
    label: "Received",
    copy: "The starting state. Nothing moves back to it.",
  },
  author_notified: {
    label: "Tell the author",
    copy: `Emails them to say something of theirs was reported and starts the ${REPORT_RESPONSE_WINDOW_HOURS} hour clock. It does not tell them who reported it or quote what was said.`,
    emails: true,
  },
  awaiting_response: {
    label: "Record their reply",
    copy: "They have come back to you. Stamps the reply and hands the decision to you.",
  },
  takedown: {
    label: "Take it down",
    copy: "Hides the content and emails the author to say so. A reported message stops being delivered, exactly as a filtered one does. Closes the report.",
    emails: true,
  },
  kept: {
    label: "Keep it",
    copy: "The content stays. You looked and no action was needed. Closes the report.",
  },
  dismissed: {
    label: "Dismiss the report",
    copy: "The report itself was not actionable: a mistake, a duplicate, or spam. Nobody is emailed. Closes the report.",
  },
};

export default async function AdminReportDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  /* Repeated from the layout on purpose. A page rendered on its own, or a
     layout that stops being reached, must still refuse. This `requireAdmin` is
     admin-session's, which reads the admin cookie against admin_users; the
     public session module's function of the same name is gone, and an import
     that drifts back to it would reopen the panel to any public account. */
  await requireAdmin("/admin");

  const { id } = await params;
  const report = await reportDetail(id);
  if (!report) notFound();

  /* One reading of "now" for the whole render, so the two deadline checks and
     the history cannot disagree with each other. */
  const now = new Date();

  const notifyBy = notifyDeadline(report.receivedAt);
  const lateToNotify = isNotifyOverdue({ state: report.state, receivedAt: report.receivedAt }, now);
  const lateToDecide = isReportOverdue(
    { state: report.state, responseDueAt: report.responseDueAt },
    now,
  );

  const options: ReportDecisionOption[] = REPORT_TRANSITIONS[report.state].map((next) => ({
    value: next,
    label: NEXT_COPY[next].label,
    copy: NEXT_COPY[next].copy,
    emails: NEXT_COPY[next].emails,
  }));

  return (
    <>
      <Link
        href="/admin/reports"
        className="inline-flex items-center gap-1.5 text-[0.85rem] font-semibold text-ink-500 transition-colors hover:text-ink-900"
      >
        <ChevronLeft className="size-4" /> Back to reports
      </Link>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {/* The page's own <h1>: the S13 shell's topbar replaced the hero
            band that used to carry the section's only one, above every page. */}
        <h1 className="text-[clamp(1.5rem,3vw,2rem)]">
          {REPORT_TARGET_LABELS[report.targetType]}: {reportReasonLabel(report.reason)}
        </h1>
        <ReportStatePill state={report.state} />
      </div>
      <p className="mt-2 text-[0.9rem] text-ink-500">
        Reported by {report.reporter?.name ?? "an account no longer on file"} ·{" "}
        {report.author ? `about ${report.author.name}` : "the author is no longer on file"}
      </p>
      <p className="mt-1 text-[0.8rem] text-ink-400">
        Filed {formatDateTime(report.receivedAt)}. All times on this page are UTC.
      </p>

      {lateToNotify ? (
        <div className="mt-6">
          <Notice tone="warn" icon={Hourglass} title="The author has not been told yet">
            We give ourselves {REPORT_NOTIFY_WITHIN_HOURS} hours to tell somebody that content of
            theirs has been reported, and that ran out on {formatDateTime(notifyBy)}. Telling them
            is the next step unless this report is spam or a duplicate, in which case dismiss it
            and nobody is emailed.
          </Notice>
        </div>
      ) : null}

      {lateToDecide && report.responseDueAt ? (
        <div className="mt-6">
          <Notice tone="warn" icon={Hourglass} title="Their time to answer has gone by">
            The {REPORT_RESPONSE_WINDOW_HOURS} hours we gave them ended on{" "}
            {formatDateTime(report.responseDueAt)}. You can decide without their side of it, and
            the record will show that you gave them the window.
          </Notice>
        </div>
      ) : null}

      <div className="mt-7 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid content-start gap-6">
          <Panel title="What was reported">
            {report.targetType === "message" ? (
              report.message ? (
                <div>
                  <div className="rounded-xl border border-line bg-canvas p-4 sm:p-5">
                    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                      <p className="text-[0.9rem] font-semibold text-ink-900">
                        {report.message.senderName ?? "Account no longer on file"}
                      </p>
                      <span className="text-[0.8rem] text-ink-400">
                        {formatDateTime(report.message.createdAt)}
                      </span>
                    </div>
                    {/* whitespace-pre-wrap, because a message is what somebody
                        typed and its line breaks are part of what was said. */}
                    <p className="mt-3 text-[0.9375rem] leading-relaxed whitespace-pre-wrap text-ink-900">
                      {report.message.body}
                    </p>
                  </div>

                  {report.message.blocked ? (
                    <div className="mt-4">
                      <Notice tone="warn" icon={ShieldAlert} title="This message is not being delivered">
                        {report.message.filterMatches.length > 0
                          ? `The filter held it back for ${describeMatches(report.message.filterMatches)}. `
                          : "It has been taken down. "}
                        The person it was addressed to has never seen it, it counts toward no unread
                        badge, and it sent no email. Only an admin, and the person who wrote it, can
                        read it at all.
                      </Notice>
                    </div>
                  ) : null}

                  <p className="mt-5 text-[0.85rem] text-ink-500">
                    <Link
                      href={`/admin/conversations/${report.message.conversationId}`}
                      className="font-semibold text-brand-700 underline-offset-4 hover:underline"
                    >
                      Read the whole conversation
                    </Link>{" "}
                    to see what was said around it.
                  </p>
                </div>
              ) : (
                <Empty>
                  The message this report points at is no longer on file. The report itself stays,
                  because the fact that somebody complained is part of the record.
                </Empty>
              )
            ) : null}

            {report.targetType === "lesson" ? (
              /* S12: `lesson_sessions`/`gigs` are dropped along with the old
                 gig/booking flow (and Whereby, and `/admin/sessions/[id]`
                 before it), so a legacy "lesson" report has nothing left to
                 show beyond the fact that it was filed. `chat/admin-queries.
                 ts`'s `reportDetail` now always answers `lesson: null` for
                 one. */
              <Empty>The lesson this report points at is no longer on file.</Empty>
            ) : null}

            {report.targetType === "profile" || report.targetType === "gig" ? (
              report.teacher ? (
                <Rows>
                  <Row label="Teacher" value={report.teacher.displayName} />
                  <Row
                    label="Application"
                    value={
                      <Link
                        href={`/admin/teachers/${report.teacher.profileId}`}
                        className="font-semibold text-brand-700 underline-offset-4 hover:underline"
                      >
                        Open their file
                      </Link>
                    }
                  />
                  <Row
                    label="Public page"
                    value={
                      <Link
                        href={`/teachers/${report.teacher.slug}`}
                        className="font-semibold text-brand-700 underline-offset-4 hover:underline"
                      >
                        /teachers/{report.teacher.slug}
                      </Link>
                    }
                  />
                </Rows>
              ) : (
                <Empty>The teacher this report points at is no longer on file.</Empty>
              )
            ) : null}

            {report.detail ? (
              <div className="mt-6">
                <p className="text-[0.8rem] font-semibold text-ink-700">
                  What the person filing it said
                </p>
                <p className="mt-2 text-[0.9rem] leading-relaxed whitespace-pre-wrap text-ink-700">
                  {report.detail}
                </p>
              </div>
            ) : (
              <p className="mt-6 text-[0.85rem] text-ink-400">
                They gave a reason but wrote nothing further.
              </p>
            )}
          </Panel>

          <Panel title="What has happened so far">
            <p className="text-[0.9rem] leading-relaxed text-ink-500">
              Read straight out of the audit log, which is where these transitions are recorded.
              There is no second history table: one record, and it keeps the ip address every
              decision came from.
            </p>

            {report.timeline.length === 0 ? (
              <div className="mt-6">
                <Empty>Nothing has been recorded against this report yet.</Empty>
              </div>
            ) : (
              <ol className="mt-6 grid gap-6">
                {report.timeline.map((entry, i) => (
                  <li key={`${entry.action}-${entry.at.toISOString()}-${i}`} className="relative pl-7">
                    <span className="absolute top-1.5 left-0 size-2.5 rounded-full bg-brand-400" />
                    {i < report.timeline.length - 1 ? (
                      <span className="absolute top-5 -bottom-6 left-[4.5px] w-px bg-line-strong" />
                    ) : null}

                    <p className="text-[0.9375rem] font-semibold text-ink-900">
                      {auditLabel(entry.action)}
                    </p>
                    <p className="mt-1 text-[0.85rem] text-ink-500">
                      {entry.actorName ?? "The system"} · {formatDateTime(entry.at)}
                    </p>
                    {typeof entry.detail?.outcome === "string" && entry.detail.outcome ? (
                      <p className="mt-2 text-[0.9rem] leading-relaxed whitespace-pre-wrap text-ink-700">
                        {entry.detail.outcome}
                      </p>
                    ) : null}
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>

        <aside className="pin-tall grid content-start gap-6">
          <Panel title="The clock">
            <Rows>
              <Row label="Filed" value={formatDateTime(report.receivedAt)} />
              <Row
                label="Tell them by"
                value={
                  report.authorNotifiedAt ? (
                    <Pill tone="ok">Done</Pill>
                  ) : (
                    <span className={lateToNotify ? "text-accent-600" : undefined}>
                      {formatDateTime(notifyBy)}
                    </span>
                  )
                }
              />
              <Row
                label="Author told"
                value={
                  report.authorNotifiedAt ? formatDateTime(report.authorNotifiedAt) : "Not yet"
                }
              />
              <Row
                label="They reply by"
                value={
                  report.responseDueAt ? (
                    <span className={lateToDecide ? "text-accent-600" : undefined}>
                      {formatDateTime(report.responseDueAt)}
                    </span>
                  ) : (
                    "Not started"
                  )
                }
              />
              <Row
                label="They replied"
                value={report.respondedAt ? formatDateTime(report.respondedAt) : "Not yet"}
              />
              <Row
                label="Closed"
                value={report.resolvedAt ? formatDateTime(report.resolvedAt) : "Still open"}
              />
            </Rows>
            <p className="mt-5 text-[0.85rem] leading-relaxed text-ink-500">
              {REPORT_STATE_COPY[report.state]}
            </p>
          </Panel>

          <Panel title="Decide">
            <ReportDecisionForm
              reportId={report.id}
              options={options}
              outcomeHint={
                options.some((option) => option.value === "author_notified")
                  ? "Required for a decision that closes the report. Telling the author does not need one."
                  : undefined
              }
            />
          </Panel>

          {report.outcome ? (
            <Panel title="What was decided">
              <p className="text-[0.9rem] leading-relaxed whitespace-pre-wrap text-ink-700">
                {report.outcome}
              </p>
            </Panel>
          ) : null}
        </aside>
      </div>
    </>
  );
}

/* ── Small helpers, local to this page ──────────────────────────────────── */

const AUDIT_LABELS: Record<string, string> = {
  "report.received": "Filed",
  "report.author_notified": "The author was told",
  "report.author_responded": "Their reply was recorded",
  "report.takedown": "Taken down",
  "report.kept": "Kept",
  "report.dismissed": "Dismissed",
};

/** An action name a reader can follow. Unknown actions print as themselves. */
function auditLabel(action: string) {
  return AUDIT_LABELS[action] ?? action;
}

/**
 * Every timestamp on this page, in UTC, and it says so.
 *
 * A report has no zone of its own: it records a moment, and the admin reading
 * it could be anywhere. Left unstated it would render on the server's clock,
 * which on the VPS is UTC and on a developer's machine is not, and this page
 * puts six of them in one column. Unlabelled, that is how a safeguarding review
 * ends up five and a half hours out on the record the whole workflow hangs on.
 */
function formatDateTime(value: Date) {
  return `${new Intl.DateTimeFormat("en-NZ", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(value)} UTC`;
}
