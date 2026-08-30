import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, Eye, ShieldAlert } from "lucide-react";

import { OfferStatusPill } from "@/components/chat/offer-status-pill";
import {
  CUSTOM_REQUEST_STATUS_LABELS,
  CUSTOM_REQUEST_STATUS_TONES,
} from "@/components/chat/custom-request-card";
import { Empty, Notice, Panel, Pill, Row, Rows } from "@/components/ui/panel";
import { adminConversation, auditConversationView } from "@/lib/chat/admin-queries";
import type { ThreadMessage, ThreadOffer } from "@/lib/chat/queries";
import { describeMatches } from "@/lib/content-filter";
import { requireAdmin } from "@/lib/session";

/**
 * One conversation, read-only.
 *
 * Three things about this page are deliberate and none of them should be
 * softened later.
 *
 * **There is no composer, ever.** An admin may read every conversation on the
 * platform and may write in none of them. An adult silently appearing in a
 * child's thread is not a moderation feature, which is the same reason S5
 * refuses an admin a lesson room url: their access to what happened is the
 * record, not the room.
 *
 * **Blocked messages are shown, and marked.** This is one of only two places a
 * held-back body is rendered to anybody but its sender, the other being the
 * report detail page. It is the whole reason the filter stores rather than
 * discards: somebody has to be able to see what a child was sent.
 *
 * **Opening this writes an audit row.** The privacy page tells students and
 * parents that an admin reading a conversation is recorded, and a promise made
 * on a public page has to be true. The write happens during the render, the way
 * `ensureLessonRoom` does on the lesson page; a duplicated row from a repeated
 * render is harmless in an access log, and a missing one is not.
 */

export const metadata: Metadata = { title: "Conversation" };

export default async function AdminConversationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  /* Repeated from the layout on purpose. A page rendered on its own, or a
     layout that stops being reached, must still refuse. */
  const admin = await requireAdmin("/admin");

  const { id } = await params;
  /* No viewer id is handed over on purpose: this screen must show every
     message, including the ones an admin who happened to be in the thread would
     otherwise read as a participant and therefore not see. The note on
     `adminConversation` spells that out. Who looked is recorded below, from the
     real session. */
  const thread = await adminConversation(id);
  if (!thread) notFound();

  /* One helper, shared with `GET /api/chat/conversations/<id>`, which also
     serves an admin a full thread and used to write nothing at all. See
     `auditConversationView`. */
  await auditConversationView({ adminId: admin.id, thread, via: "oversight" });

  const blocked = thread.messages.filter((message) => message.blocked).length;

  return (
    <>
      <Link
        href="/admin/conversations"
        className="inline-flex items-center gap-1.5 text-[0.85rem] font-semibold text-ink-500 transition-colors hover:text-ink-900"
      >
        <ChevronLeft className="size-4" /> Back to conversations
      </Link>

      <h2 className="mt-5 text-[1.375rem] sm:text-[1.5rem]">
        {thread.studentName} and {thread.teacherName}
      </h2>
      <p className="mt-2 text-[0.9rem] text-ink-500">
        {thread.source === "booking"
          ? "Opened by a booking between them."
          : "Opened by a request for a custom plan."}{" "}
        {thread.messages.length === 1 ? "1 message" : `${thread.messages.length} messages`}
        {blocked > 0 ? `, ${blocked} of them held back.` : "."}
      </p>
      <p className="mt-1 text-[0.8rem] text-ink-400">
        {/* The thread's own clock is named rather than used, because two people
            in two countries have no shared local reading of it. This page is a
            record, so it renders in UTC like every other admin timestamp. */}
        Times are shown in UTC. The people in this thread read them in{" "}
        {thread.timezone}.
      </p>

      <div className="mt-6">
        <Notice tone="info" icon={Eye} title="You are reading this as an admin">
          Neither of them can be replied to from here, and nothing on this page changes what either
          of them sees. Opening this conversation has been recorded against your account.
        </Notice>
      </div>

      <div className="mt-7 grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <div className="grid content-start gap-6">
          <Panel title="Everything that was said">
            {thread.messages.length === 0 ? (
              <Empty>
                Nothing has been sent in this thread yet. It exists because a booking or a custom
                request opened it.
              </Empty>
            ) : (
              <ol className="grid gap-4">
                {thread.messages.map((message) => (
                  <MessageRow key={message.id} message={message} />
                ))}
              </ol>
            )}
          </Panel>

          {thread.offers.length > 0 ? (
            <Panel title="Offers on this thread">
              <ul className="grid gap-4">
                {thread.offers.map((offer) => (
                  <OfferRow key={offer.id} offer={offer} />
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>

        <aside className="pin-tall grid content-start gap-6">
          <Panel title="Who is in it">
            <Rows>
              <Row label="Student" value={thread.studentName} />
              <Row
                label="Teacher"
                value={
                  <Link
                    href={`/teachers/${thread.teacherSlug}`}
                    className="font-semibold text-brand-700 underline-offset-4 hover:underline"
                  >
                    {thread.teacherName}
                  </Link>
                }
              />
              <Row
                label="Opened by"
                value={thread.source === "booking" ? "A booking" : "A custom request"}
              />
              <Row label="Their time zone" value={thread.timezone} />
              <Row label="Messages" value={String(thread.messages.length)} />
              <Row
                label="Held back"
                value={blocked > 0 ? <Pill tone="warn">{blocked}</Pill> : "None"}
              />
            </Rows>
          </Panel>

          {thread.customRequest ? (
            <Panel title="What they asked for">
              <Rows>
                <Row label="Subject" value={thread.customRequest.subject} />
                <Row
                  label="Sessions a week"
                  value={thread.customRequest.sessionsPerWeek?.toString() ?? "Not said"}
                />
                <Row label="Budget" value={thread.customRequest.budgetLabel ?? "Not said"} />
                <Row
                  label="State"
                  value={
                    /* The label map, not the raw enum. Everything else on these
                       screens is prose, and a lowercase "withdrawn" in the
                       middle of it reads as a leak rather than a value. */
                    <Pill tone={CUSTOM_REQUEST_STATUS_TONES[thread.customRequest.status]}>
                      {CUSTOM_REQUEST_STATUS_LABELS[thread.customRequest.status]}
                    </Pill>
                  }
                />
              </Rows>
              {thread.customRequest.goals ? (
                <p className="mt-5 text-[0.9rem] leading-relaxed whitespace-pre-wrap text-ink-700">
                  {thread.customRequest.goals}
                </p>
              ) : null}
              {thread.customRequest.preferredSchedule ? (
                <p className="mt-3 text-[0.85rem] leading-relaxed text-ink-500">
                  When they can do it: {thread.customRequest.preferredSchedule}
                </p>
              ) : null}
            </Panel>
          ) : null}
        </aside>
      </div>
    </>
  );
}

/* ── Small helpers, local to this page ──────────────────────────────────── */

const ROLE_LABELS: Record<ThreadMessage["senderRole"], string> = {
  student: "Student",
  teacher: "Teacher",
  system: "Automatic",
};

/**
 * One message, with the held-back ones called out rather than hidden.
 *
 * The lemon call-out is the same one the teacher's schedule uses for a note
 * that wants attention. There is no red in this palette by design, and a
 * blocked message is not an emergency: it is a message that did not arrive.
 */
function MessageRow({ message }: { message: ThreadMessage }) {
  return (
    <li
      className={
        message.blocked
          ? "rounded-xl border border-accent-200 bg-accent-50 p-4 sm:p-5"
          : "rounded-xl border border-line bg-canvas p-4 sm:p-5"
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <p className="text-[0.9rem] font-semibold text-ink-900">{message.senderName}</p>
          <Pill tone={message.senderRole === "teacher" ? "ok" : "neutral"}>
            {ROLE_LABELS[message.senderRole]}
          </Pill>
        </div>
        <span className="text-[0.8rem] text-ink-400">
          {formatDateTime(new Date(message.createdAt))}
        </span>
      </div>

      {/* whitespace-pre-wrap, because a message is what somebody typed and the
          line breaks are part of what was said. */}
      <p className="mt-3 text-[0.9375rem] leading-relaxed whitespace-pre-wrap text-ink-900">
        {message.body}
      </p>

      {message.blocked ? (
        <p className="mt-3 flex items-start gap-2 text-[0.82rem] leading-relaxed font-semibold text-accent-600">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" />
          <span>
            Held back and never delivered
            {message.filterMatches.length > 0
              ? `: it contained ${describeMatches(message.filterMatches)}.`
              : "."}{" "}
            Only you and the person who wrote it can read this.
          </span>
        </p>
      ) : null}
    </li>
  );
}

/** One offer, flat and read-only. No accept, no decline, no withdraw. */
function OfferRow({ offer }: { offer: ThreadOffer }) {
  return (
    <li className="rounded-xl border border-line bg-canvas p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p className="text-[0.9375rem] font-semibold text-ink-900">
          {offer.sessionsCount === 1 ? "1 session" : `${offer.sessionsCount} sessions`} of{" "}
          {offer.durationMinutes} minutes
        </p>
        <OfferStatusPill status={offer.status} />
      </div>

      <p className="mt-2 text-[0.9rem] text-ink-700">
        {offer.totalLabel} in total, {offer.perSessionLabel} a session
        {offer.gigTitle ? ` · ${offer.gigTitle}` : ""}
      </p>

      <p className="mt-1 text-[0.8rem] text-ink-400">
        Sent {formatDateTime(new Date(offer.createdAt))}
        {offer.expiresAt ? ` · expires ${formatDateTime(new Date(offer.expiresAt))}` : ""}
      </p>

      {offer.proposedTimes.length > 0 ? (
        <ul className="mt-3 grid gap-1 text-[0.85rem] text-ink-500">
          {offer.proposedTimes.map((iso) => (
            <li key={iso}>{formatDateTime(new Date(iso))}</li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

/**
 * UTC, and it says so.
 *
 * The student and the teacher read these times on their own clocks, which the
 * header names. This page is a record rather than a thread, and a record that
 * quietly renders on whatever zone the server is set to is how a safeguarding
 * review ends up hours out on the one line that mattered.
 */
function formatDateTime(value: Date) {
  return `${new Intl.DateTimeFormat("en-NZ", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(value)} UTC`;
}
