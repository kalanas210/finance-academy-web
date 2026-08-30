import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft, CircleAlert } from "lucide-react";

import { BookingStatusPill } from "@/components/bookings/booking-status-pill";
import {
  bookingDateLabel,
  bookingRangeLabel,
  timezoneNote,
} from "@/components/bookings/booking-list";
import { LessonStatusPill } from "@/components/lessons/lesson-status-pill";
import { RecordingControls } from "@/components/admin/recording-controls";
import { Empty, Notice, Panel, Pill, Row, Rows } from "@/components/ui/panel";
import { adminLessonDetail } from "@/lib/lessons/admin-queries";
import type { LessonParticipantRow } from "@/lib/lessons/queries";
import { requireAdmin } from "@/lib/session";
import { isSimulatedRoom, RECORDING_RETENTION_DAYS } from "@/lib/whereby";

/**
 * One lesson, and everything that happened in it.
 *
 * The reader is usually here for one of two reasons: a recording is missing,
 * or somebody has asked who was in the room. So the roster and the attendance
 * intervals sit in the main column where they are read, and the recording, the
 * hold and the log of who has already watched sit together in the aside where
 * they are acted on.
 *
 * The room urls are deliberately absent from this page. `AdminLessonDetail`
 * carries the whole session row, urls included, and none of the four is ever
 * rendered: an adult quietly walking into a child's lesson is not a moderation
 * feature. An admin's access to what happened is the recording, through the
 * audited player.
 */

export const metadata: Metadata = { title: "Lesson" };

export default async function AdminLessonDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  /* Repeated from the layout on purpose. A page rendered on its own, or a
     layout that stops being reached, must still refuse. */
  await requireAdmin("/admin");

  const { id } = await params;
  const detail = await adminLessonDetail(id);
  if (!detail) notFound();

  const { session, teacher, gig, bookings, participants, recordingViews } = detail;

  /* One reading of "now" for the whole render, so the finished check and the
     attendance lines cannot disagree. */
  const now = new Date();

  /* The teacher's zone is the closest thing this page has to a home clock: the
     students on one session can be in four countries, so their own booking
     zone is used for their own row and nowhere else. */
  const zone = teacher?.timezone ?? "UTC";
  const simulated = isSimulatedRoom(session.wherebyMeetingId);
  const finished = session.endsAt < now && session.status !== "cancelled";
  const missingRecording = finished && !session.recordingId && !simulated;
  const confirmed = bookings.filter((booking) => booking.status === "confirmed").length;

  return (
    <>
      <Link
        href="/admin/sessions"
        className="inline-flex items-center gap-1.5 text-[0.85rem] font-semibold text-ink-500 transition-colors hover:text-ink-900"
      >
        <ChevronLeft className="size-4" /> Back to lessons
      </Link>

      <h2 className="mt-5 text-[1.375rem] sm:text-[1.5rem]">{gig?.title ?? "Lesson"}</h2>
      <p className="mt-2 text-[0.9rem] text-ink-500">
        {teacher?.displayName ?? "Teacher no longer on file"} ·{" "}
        {bookingDateLabel(session.startsAt, zone)} ·{" "}
        {bookingRangeLabel(session.startsAt, session.endsAt, zone)}
      </p>
      <p className="mt-1 text-[0.8rem] text-ink-400">{timezoneNote(zone)}</p>

      {missingRecording ? (
        <div className="mt-6">
          <Notice tone="warn" icon={CircleAlert} title="This lesson finished with no recording">
            Recording starts on its own when the first person arrives, so nothing on file usually
            means nobody joined, or the room was never created. The attendance below is the place
            to check which of the two it was.
          </Notice>
        </div>
      ) : null}

      <div className="mt-7 grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid content-start gap-6">
          <Panel title="This lesson">
            <Rows>
              <Row label="Status" value={<LessonStatusPill status={session.status} />} />
              <Row
                label="Teacher"
                value={
                  teacher ? (
                    <Link
                      href={`/admin/teachers/${teacher.profileId}`}
                      className="font-semibold text-brand-700 underline-offset-4 hover:underline"
                    >
                      {teacher.displayName}
                    </Link>
                  ) : (
                    "No longer on file"
                  )
                }
              />
              <Row label="Subject" value={gig?.subject ?? "Not recorded"} />
              <Row label="Starts" value={formatInstant(session.startsAt, zone)} />
              <Row label="Ends" value={formatInstant(session.endsAt, zone)} />
              <Row
                label="Room"
                value={
                  simulated ? (
                    <Pill tone="muted">Simulated room</Pill>
                  ) : session.wherebyMeetingId ? (
                    <Pill tone="ok">Created</Pill>
                  ) : (
                    <Pill tone="warn">Not created</Pill>
                  )
                }
              />
              {/* The meeting reference, which is what a support ticket to
                  Whereby needs. The room urls are not here, and not anywhere
                  else on this page either. */}
              <Row label="Room reference" value={session.wherebyMeetingId ?? "None"} />
              <Row label="Bookings" value={`${confirmed} confirmed of ${bookings.length}`} />
            </Rows>
          </Panel>

          <Panel title="Who booked">
            {bookings.length === 0 ? (
              <Empty>
                No booking points at this lesson. That is unusual: a lesson is created by a paid
                booking, so it normally means the booking was moved or deleted afterwards.
              </Empty>
            ) : (
              <ul className="grid gap-4">
                {bookings.map((booking) => (
                  <li key={booking.id} className="rounded-xl border border-line bg-canvas p-4 sm:p-5">
                    <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                      <div className="min-w-0">
                        <p className="text-[0.9375rem] font-semibold text-ink-900">
                          {booking.studentName ?? "Account no longer on file"}
                        </p>
                        <p className="mt-1 truncate text-[0.85rem] text-ink-500">
                          {booking.studentEmail ?? "No email on the account"}
                        </p>
                        <p className="mt-1 text-[0.8rem] text-ink-400">
                          {booking.reference} ·{" "}
                          {bookingRangeLabel(session.startsAt, session.endsAt, booking.timezone)}{" "}
                          in their own zone
                        </p>
                      </div>
                      <BookingStatusPill status={booking.status} />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel title="Who joined">
            <p className="text-[0.9rem] leading-relaxed text-ink-500">
              One entry per join, so a dropped connection reads as two visits rather than
              overwriting the first. These come from Whereby as people arrive and leave.
            </p>

            {participants.length === 0 ? (
              <div className="mt-6">
                <Empty>
                  Nobody has been recorded joining this lesson.
                  {session.endsAt < now
                    ? " For a lesson that has finished, that usually means it did not go ahead."
                    : " Entries appear here as people arrive."}
                </Empty>
              </div>
            ) : (
              <ol className="mt-6 grid gap-6">
                {participants.map((entry, i) => (
                  <li key={entry.id} className="relative pl-7">
                    <span className="absolute top-1.5 left-0 size-2.5 rounded-full bg-brand-400" />
                    {i < participants.length - 1 ? (
                      <span className="absolute top-5 -bottom-6 left-[4.5px] w-px bg-line-strong" />
                    ) : null}

                    <div className="flex flex-wrap items-center gap-2.5">
                      <p className="text-[0.9375rem] font-semibold text-ink-900">
                        {participantName(entry)}
                      </p>
                      <Pill tone={entry.role === "teacher" ? "ok" : "neutral"}>
                        {roleLabel(entry.role)}
                      </Pill>
                    </div>
                    <p className="mt-1.5 text-[0.9rem] leading-relaxed text-ink-700">
                      {intervalLabel(entry, zone)}
                    </p>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>

        <aside className="pin-tall grid content-start gap-6">
          <Panel title="Recording">
            <p className="mb-5 text-[0.85rem] leading-relaxed text-ink-500">
              Recordings are kept for {RECORDING_RETENTION_DAYS} days and then deleted
              automatically, unless a hold is set. They stay in Whereby&rsquo;s store; nothing is
              copied here.
            </p>

            <RecordingControls
              sessionId={session.id}
              recordingId={session.recordingId}
              recordingStatus={session.recordingStatus}
              /* Dates cross into a client component as ISO strings. A Date
                 object would be serialised anyway, and passing one invites a
                 reader to format it in whichever zone the browser happens to
                 be in. */
              recordingAvailableAt={session.recordingAvailableAt?.toISOString() ?? null}
              deleteAfter={session.deleteAfter?.toISOString() ?? null}
              hold={session.hold}
              deleted={Boolean(session.recordingDeletedAt)}
              simulated={simulated}
            />
          </Panel>

          <Panel title="Who has watched it">
            {recordingViews.length === 0 ? (
              <Empty>Nobody has opened this recording.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {recordingViews.map((view, i) => (
                  <li key={`${view.at.toISOString()}-${i}`} className="py-3 first:pt-0">
                    <p className="text-[0.9rem] font-semibold text-ink-900">
                      {view.adminName ?? "Account no longer on file"}
                    </p>
                    <p className="mt-1 text-[0.8rem] text-ink-400">{formatDateTime(view.at)}</p>
                  </li>
                ))}
              </ul>
            )}
            <p className="mt-5 text-[0.8rem] leading-relaxed text-ink-500">
              The twenty most recent views, read from the audit log. Every view is kept there for
              good, including the ip address it came from.
            </p>
          </Panel>
        </aside>
      </div>
    </>
  );
}

/* ── Small helpers, local to this page ──────────────────────────────────── */

const ROLE_LABELS: Record<LessonParticipantRow["role"], string> = {
  student: "Student",
  teacher: "Teacher",
  admin: "Admin",
};

function roleLabel(role: LessonParticipantRow["role"]) {
  return ROLE_LABELS[role];
}

/**
 * Who this entry was.
 *
 * The display name comes from the url the lesson page handed that viewer, so
 * it is the name they were shown under in the call. A join with no metadata at
 * all still gets a row, because somebody was in the room, and saying so
 * plainly is better than dropping them from the record.
 */
function participantName(entry: LessonParticipantRow) {
  if (entry.displayName) return entry.displayName;
  if (entry.userId) return `Account ${entry.userId.slice(0, 8)}`;
  return "Unidentified participant";
}

/** "Joined 5:31 PM, left 6:28 PM. 57 minutes." */
function intervalLabel(entry: LessonParticipantRow, zone: string) {
  const { joinedAt, leftAt } = entry;

  if (joinedAt && leftAt) {
    const minutes = Math.max(0, Math.round((leftAt.getTime() - joinedAt.getTime()) / 60_000));
    return `Joined ${timeLabel(joinedAt, zone)}, left ${timeLabel(leftAt, zone)}. ${
      minutes === 1 ? "1 minute" : `${minutes} minutes`
    }.`;
  }
  if (joinedAt) return `Joined ${timeLabel(joinedAt, zone)}. No leave has been recorded.`;
  /* A leave with no join. Whereby delivers events out of order often enough
     that this is a real state rather than a bug worth hiding. */
  if (leftAt) return `Left ${timeLabel(leftAt, zone)}. No join was recorded for this visit.`;
  return "No times were recorded for this visit.";
}

function timeLabel(instant: Date, zone: string) {
  return new Intl.DateTimeFormat("en-NZ", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: safeZone(zone),
  }).format(instant);
}

/** The full instant, in the teacher's zone, for a facts row. */
function formatInstant(instant: Date, zone: string) {
  return new Intl.DateTimeFormat("en-NZ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: safeZone(zone),
  }).format(instant);
}

/**
 * An audit timestamp, in UTC, and it says so.
 *
 * An audit row has no zone of its own: it records a moment, not a lesson, and
 * the admin who caused it could have been anywhere. Left unstated it would read
 * on the server's clock, which on the VPS is UTC and on a developer's machine
 * is not, and it would sit in the same column as the lesson header's "Times
 * shown in Asia/Colombo" and the recording panel's stamps that already say
 * UTC. Three clocks in one column with only two of them labelled is how a
 * safeguarding review ends up five and a half hours out on the one record the
 * retention policy hangs on.
 */
function formatDateTime(value: Date) {
  return `${new Intl.DateTimeFormat("en-NZ", {
    dateStyle: "long",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(value)} UTC`;
}

/**
 * A stored zone that Intl refuses would throw during render and take the whole
 * page with it. A teacher profile carries a free text zone, so this is not
 * hypothetical.
 */
function safeZone(zone: string) {
  try {
    new Intl.DateTimeFormat("en-NZ", { timeZone: zone });
    return zone;
  } catch {
    return "UTC";
  }
}
