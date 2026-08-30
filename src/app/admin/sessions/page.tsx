import type { Metadata } from "next";
import Link from "next/link";
import { CalendarClock, CircleAlert, ShieldCheck, Video } from "lucide-react";

import { LessonStatusPill } from "@/components/lessons/lesson-status-pill";
import { Empty, Notice, Pill } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import { adminLessonCounts, adminLessons } from "@/lib/lessons/admin-queries";
import type { AdminLessonFilter, AdminLessonRow } from "@/lib/lessons/admin-queries";
import { requireAdmin } from "@/lib/session";
import { cn } from "@/lib/utils";

/**
 * Every lesson the platform has run or is about to run.
 *
 * The screen exists for one question that has a deadline attached: did this
 * lesson record, and if not, does somebody need to know today. So the missing
 * recordings are counted at the top, called out in a notice, and reachable as
 * a filter, and one predicate in `adminLessons` defines all three, so the
 * count, the notice and the list can never disagree with each other.
 *
 * This screen is deliberately a SUPERSET of what the nightly job emails about.
 * The job only alerts on a lesson that had a room and still produced nothing,
 * after an hour's grace for Whereby to finish processing, and only once per
 * lesson. A lesson that never got a room at all is a different fault with a
 * different fix, and it belongs in front of an admin without also arriving as
 * an email every night. So a number here with no email behind it is correct,
 * not a bug; the notice below says which two causes it covers.
 *
 * The filters are links rather than a control, matching the applications
 * queue: an admin can bookmark "everything with no recording" and send it to
 * somebody else.
 */

export const metadata: Metadata = { title: "Lessons" };

/* Every column of the list, so the header and the rows cannot drift. */
const COLUMNS = "sm:grid-cols-[minmax(0,1.5fr)_200px_minmax(0,0.9fr)_130px]";

const FILTERS: { value: AdminLessonFilter; label: string }[] = [
  { value: null, label: "All" },
  { value: "upcoming", label: "Upcoming" },
  { value: "finished", label: "Finished" },
  { value: "recorded", label: "Recorded" },
  { value: "missing", label: "Missing recording" },
  { value: "held", label: "On hold" },
];

export default async function AdminLessonsPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string }>;
}) {
  /* Repeated from the layout on purpose. A page rendered on its own, or a
     layout that stops being reached, must still refuse. */
  await requireAdmin("/admin");

  const { status } = await searchParams;

  /* Anything not on the list reads as "no filter". A hand-typed status must
     not reach the query, and it must not blank the page either. */
  const active = FILTERS.find((f) => f.value !== null && f.value === status)?.value ?? null;

  const [counts, rows] = await Promise.all([adminLessonCounts(), adminLessons(active)]);

  /* Read once, here, rather than inside the map: "now" has to mean the same
     instant for every row, and the React Compiler will not have a new Date()
     in the middle of a render. */
  const now = new Date();

  const stats = [
    {
      href: "/admin/sessions?status=upcoming",
      icon: CalendarClock,
      value: counts.upcoming,
      label: "Upcoming lessons",
      copy: "Booked and not cancelled, from the next one onwards.",
    },
    {
      href: "/admin/sessions?status=finished",
      icon: Video,
      value: counts.finishedToday,
      label: "Finished in the last day",
      copy: "A rolling 24 hours, so the number means the same thing in every region.",
    },
    {
      href: "/admin/sessions?status=missing",
      icon: CircleAlert,
      value: counts.missingRecording,
      label: "Missing a recording",
      copy: "Finished, not cancelled, and nothing on file. Worth a look.",
    },
    {
      href: "/admin/sessions?status=held",
      icon: ShieldCheck,
      value: counts.held,
      label: "Recordings on hold",
      copy: "Exempt from the automatic sweep until somebody releases them.",
    },
  ];

  return (
    <>
      <h2 className="text-[1.375rem] sm:text-[1.5rem]">Lessons</h2>

      <div className="mt-7 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
        {stats.map((stat, i) => (
          <Reveal key={stat.label} delay={i * 0.06} className="h-full">
            <Link
              href={stat.href}
              className="flex h-full flex-col rounded-2xl border border-line bg-white p-6 shadow-[var(--shadow-card)] transition-all duration-400 ease-[cubic-bezier(.16,1,.3,1)] hover:-translate-y-1 hover:border-brand-400 hover:shadow-[var(--shadow-lift)]"
            >
              <span className="grid size-10 place-items-center rounded-xl bg-brand-50 text-brand-700">
                <stat.icon className="size-5" />
              </span>
              <span className="mt-5 text-[2rem] leading-none font-semibold tracking-[-0.03em] text-ink-900">
                {stat.value}
              </span>
              <span className="mt-2 text-[0.9375rem] font-semibold text-ink-900">{stat.label}</span>
              <span className="mt-1.5 text-[0.85rem] leading-relaxed text-ink-500">{stat.copy}</span>
            </Link>
          </Reveal>
        ))}
      </div>

      {/* The alert, on every view of the screen rather than only inside its own
          filter. A finished lesson with nothing on file is a safeguarding gap,
          and a gap nobody stumbles across is a gap nobody closes. */}
      {counts.missingRecording > 0 ? (
        <div className="mt-6">
          <Notice tone="warn" icon={CircleAlert} title="Some finished lessons have no recording">
            {counts.missingRecording === 1
              ? "One lesson has finished with nothing recorded against it. "
              : `${counts.missingRecording} lessons have finished with nothing recorded against them. `}
            Recording starts on its own when the first person arrives, so a gap usually means
            nobody joined, or the room was never created.{" "}
            <Link
              href="/admin/sessions?status=missing"
              className="font-semibold text-brand-700 underline-offset-4 hover:underline"
            >
              See which ones
            </Link>
            .
          </Notice>
        </div>
      ) : null}

      <div className="mt-7 flex flex-wrap gap-2">
        {FILTERS.map((filter) => {
          const selected = filter.value === active;
          return (
            <Link
              key={filter.label}
              href={filter.value ? `/admin/sessions?status=${filter.value}` : "/admin/sessions"}
              aria-current={selected ? "page" : undefined}
              className={cn(
                "rounded-[6px] border px-4 py-2.5 text-[0.85rem] font-semibold transition-colors duration-200",
                selected
                  ? "border-accent-400 bg-accent-400 text-pine-950"
                  : "border-line-strong bg-white text-ink-700 hover:border-brand-400 hover:text-brand-700",
              )}
            >
              {filter.label}
            </Link>
          );
        })}
      </div>

      <p className="mt-5 text-[0.85rem] text-ink-400">
        {rows.length === 1 ? "1 lesson" : `${rows.length} lessons`}
        {active ? " in this view. " : ". "}
        {/* A lesson has students in several zones at once, so there is no one
            local reading of it. UTC is the same everywhere, and saying so is
            better than quietly using whatever zone this server is set to. */}
        Times are shown in UTC.
      </p>

      {rows.length === 0 ? (
        <div className="mt-6">
          <Empty>
            {active
              ? "No lessons match this view."
              : "No lessons yet. One is created the moment a booking is paid for."}
          </Empty>
        </div>
      ) : (
        <div className="mt-6">
          <div
            className={`hidden border-b border-line pb-3 text-[0.8rem] font-semibold text-ink-700 sm:grid sm:gap-4 ${COLUMNS}`}
          >
            <span>Lesson</span>
            <span>When</span>
            <span>Recording</span>
            <span>Status</span>
          </div>

          <ul className="divide-y divide-line">
            {rows.map((row) => (
              <li key={row.id} className={`grid gap-1.5 py-4 sm:gap-4 ${COLUMNS}`}>
                <div className="min-w-0">
                  <Link
                    href={`/admin/sessions/${row.id}`}
                    className="text-[0.9375rem] font-semibold text-ink-900 underline-offset-4 transition-colors hover:text-brand-700 hover:underline"
                  >
                    {row.gigTitle ?? "Lesson"}
                  </Link>
                  <span className="mt-1 block truncate text-[0.85rem] text-ink-500">
                    {row.teacherName ?? "Teacher no longer on file"}
                  </span>
                  <span className="mt-1 block text-[0.8rem] text-ink-400">
                    {seatLabel(row.seatCount)} · {joinedLabel(row, now)}
                  </span>
                </div>

                <span className="text-[0.9rem] text-ink-700">
                  {formatDay(row.startsAt)}
                  <span className="block text-[0.85rem] text-ink-500">
                    {formatRange(row.startsAt, row.endsAt)}
                  </span>
                </span>

                <span className="mt-1 flex flex-wrap items-center gap-2 sm:mt-0">
                  <RecordingPill row={row} now={now} />
                  {row.hold ? <Pill tone="warn">On hold</Pill> : null}
                  {!row.hasRoom && row.status !== "cancelled" ? (
                    <Pill tone="warn">No room</Pill>
                  ) : null}
                </span>

                <span className="mt-1 sm:mt-0">
                  <LessonStatusPill status={row.status} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  );
}

/* ── Small helpers, local to this page ──────────────────────────────────── */

/**
 * What the recording column says, in one place.
 *
 * "No recording" is reserved for a lesson that has actually finished. Before
 * that there is simply nothing to have yet, and a warning pill on every future
 * lesson would train an admin to ignore the one that matters.
 */
function RecordingPill({ row, now }: { row: AdminLessonRow; now: Date }) {
  if (row.simulatedRoom) return <Pill tone="muted">Simulated room</Pill>;
  if (row.recordingDeletedAt) return <Pill tone="muted">Deleted</Pill>;
  if (row.recordingStatus === "failed") return <Pill tone="warn">Failed</Pill>;
  if (row.recordingId) return <Pill tone="ok">Recorded</Pill>;
  if (row.status === "cancelled") return <Pill tone="muted">Cancelled</Pill>;
  if (row.endsAt < now) return <Pill tone="warn">No recording</Pill>;
  return <Pill tone="neutral">Not started</Pill>;
}

function seatLabel(count: number) {
  return count === 1 ? "1 booking" : `${count} bookings`;
}

/**
 * Attendance, with the same time guard `RecordingPill` uses six lines above.
 *
 * "Nobody joined" is a verdict on a lesson that is over, and it is the exact
 * wording `BookingStatusPill` puts on the `no_show` status. Printing it against
 * a lesson that has not started yet reads as a failure on every healthy booking
 * in the upcoming view, which is precisely the training-an-admin-to-ignore-it
 * problem the recording pill was written to avoid.
 */
function joinedLabel(row: AdminLessonRow, now: Date) {
  if (row.participantCount === 0) {
    return row.endsAt < now ? "nobody joined" : "not started yet";
  }
  return row.participantCount === 1 ? "1 person joined" : `${row.participantCount} people joined`;
}

/** "Tuesday 3 September 2026", in UTC, as the caption above the list says. */
function formatDay(instant: Date) {
  return new Intl.DateTimeFormat("en-NZ", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(instant);
}

/** "5:30 PM to 6:30 PM", in UTC. */
function formatRange(startsAt: Date, endsAt: Date) {
  const time = new Intl.DateTimeFormat("en-NZ", {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  });
  return `${time.format(startsAt)} to ${time.format(endsAt)}`;
}
