import type { Metadata } from "next";
import type { ReactNode } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarCheck, CircleAlert, Clock3, Info, LifeBuoy, ShieldCheck } from "lucide-react";

import { BookingStatusPill } from "@/components/bookings/booking-status-pill";
import {
  bookingDateLabel,
  bookingRangeLabel,
  bookingTimeLabel,
  timezoneNote,
} from "@/components/bookings/booking-list";
import { ReportControl } from "@/components/chat/report-control";
import { PageHero } from "@/components/layout/page-hero";
import { LessonCountdown } from "@/components/lessons/lesson-countdown";
import { LessonRoom } from "@/components/lessons/lesson-room";
import { LessonStatusPill } from "@/components/lessons/lesson-status-pill";
import { countdownLabel } from "@/components/lessons/lesson-timing";
import { RecordingNotice } from "@/components/lessons/recording-notice";
import { ButtonLink } from "@/components/ui/button";
import { Empty, Notice, Panel, Row, Rows } from "@/components/ui/panel";
import type { AuthUser } from "@/lib/auth";
import { timezoneLabel } from "@/lib/booking/timezones";
import {
  lessonForViewer,
  participantsForSession,
  seatRosterForSession,
  type LessonParticipantRow,
  type LessonViewerRole,
  type SeatRosterRow,
} from "@/lib/lessons/queries";
import { ensureLessonRoom } from "@/lib/lessons/room";
import { canBook, isRestricted, isSuspended, requireUser } from "@/lib/session";
import { profileForUser } from "@/lib/teacher-queries";
import { embedRoomUrl, isSimulatedRoom, ROOM_GRACE_MINUTES, roomUrlForViewer } from "@/lib/whereby";

/**
 * One lesson, and the room it happens in.
 *
 * This is the only way into a Whereby room anywhere in the product. No email
 * carries a room address, the calendar file's LOCATION is this page's url, and
 * there is no external Meet or Zoom link anywhere: everything points here, and
 * here is where the decision about who may go in actually gets made. That is
 * the whole point. A url that lets somebody into a video call with a child
 * cannot be a thing that survives being forwarded.
 *
 * Four gates run, in this order, and each is the only place its rule lives.
 *
 * `requireUser` first, so a signed-out reader is sent to sign in and brought
 * straight back rather than shown a 404 for a lesson that is genuinely theirs.
 *
 * `lessonForViewer` second. It answers null unless the reader is this lesson's
 * student, its teacher, or an admin, and null becomes a 404. Deliberately never
 * a 403: an id that says "forbidden" when it is real and "not found" when it is
 * invented is an id anybody can test.
 *
 * `canBook` third, for students only. A 13 to 15 account whose parent has not
 * approved yet can read the whole site and cannot join a lesson, which is the
 * rule S1 wrote down and the third of the three places it is enforced, after
 * checkout and the checkout API. A blocked student gets this page with no join
 * url anywhere in it, not a disabled button and not a hidden frame.
 *
 * `ensureLessonRoom` last, and only for a reader who has passed all three. It
 * is called on every render because the post-commit hook in fulfilment can
 * simply not have run: a replayed payment webhook returns `already_fulfilled`,
 * which carries no session id and can never reach that hook. Healing the room
 * here is what makes a paid lesson always have a room to walk into.
 */

export const metadata: Metadata = {
  title: "Your lesson",
  /* A room for one student's lesson has nothing for a crawler, and following
     links out of it would only put the account pages in front of one. */
  robots: { index: false, follow: false },
};

/**
 * How early the door opens, in minutes before the start.
 *
 * The Whereby room itself has no start time: `createRoom` deliberately sends
 * only an `endDate`, so this page is the gate on when anybody may go in. A
 * quarter of an hour is enough for a student to settle and sort their audio out
 * without the lesson feeling as though it has already begun.
 *
 * A teacher gets an hour, because a teacher wants to be set up before their
 * student arrives rather than at the same moment, and because the person
 * running the lesson is not the person the door is there to protect.
 */
const STUDENT_DOOR_MINUTES = 15;
const TEACHER_DOOR_MINUTES = 60;

const MS_PER_MINUTE = 60_000;

export default async function LessonPage({ params }: { params: Promise<{ id: string }> }) {
  /* A Promise, as every dynamic segment is in this version of Next. Spelled out
     rather than taken from the generated `PageProps` helper, matching the other
     signed-in pages: that helper is built from the routes the dev server has
     compiled, and a brand new route has not been compiled the first time
     anybody type-checks it. */
  const { id } = await params;

  const user = await requireUser(`/lessons/${id}`);
  const profile = await profileForUser(user.id);

  const view = await lessonForViewer(id, {
    userId: user.id,
    isAdmin: Boolean(user.isAdmin),
    teacherProfileId: profile?.id ?? null,
  });

  if (!view) notFound();

  const { session, gig, teacher, booking, bookingCount, viewerRole, timezone } = view;

  /* One clock reading for the whole render, taken once and up here. Every "has
     this started" and "is this over" below compares against this single
     instant, so the page cannot contradict itself halfway down, and the React
     Compiler is not asked to tolerate a clock read in the middle of a render. */
  const now = new Date();
  const nowMs = now.getTime();

  /*
   * The account gate, and it applies to every role rather than only to
   * students.
   *
   * The consent half is students only, because that rule is about a child's
   * parent approving what happens to their child and not about permission to
   * work. The other two halves are not.
   *
   * A suspended account is closed to everybody who holds one. Suspension is the
   * lever this product pulls when something is wrong with a person, and the one
   * place it must not be ignored is the door into a live video call with a
   * child.
   *
   * A teacher's door additionally depends on the profile still being approved.
   * `lessonForViewer` awards the teacher role on nothing but a profile id
   * matching the session, and the only takedown the product has is moving an
   * approved application to `rejected`, which sets `is_live = false` and
   * `user.is_teacher = false` and touches no lesson at all. Their scheduled
   * lessons survive the takedown, and without this line so would their host
   * door, an hour before every one of them.
   */
  const suspended = isSuspended(user);
  const consentBlocked = viewerRole === "student" && !canBook(user);
  const teacherTakenDown = viewerRole === "teacher" && profile?.status !== "approved";
  const blocked = suspended || consentBlocked || teacherTakenDown;

  /* Skipped entirely for anybody the gate refused. Creating a room for a lesson
     the only person asking may not enter would be a real room at Whereby,
     standing open, for no reason. */
  const room = blocked ? null : await ensureLessonRoom(id);

  /* `ensureLessonRoom` hands back the row as it stands after any healing, so
     room columns are read from there and the lesson's own facts from the row we
     already had. They are the same row; this one is simply fresher. */
  const current = room?.session ?? session;

  const cancelled = current.status === "cancelled";
  const simulated = isSimulatedRoom(current.wherebyMeetingId);

  const closesAtMs = session.endsAt.getTime() + ROOM_GRACE_MINUTES * MS_PER_MINUTE;
  const finished = nowMs >= closesAtMs;

  const doorMinutes = viewerRole === "teacher" ? TEACHER_DOOR_MINUTES : STUDENT_DOOR_MINUTES;
  const opensAtMs = session.startsAt.getTime() - doorMinutes * MS_PER_MINUTE;
  const doorOpen = nowMs >= opensAtMs;

  /* The teacher gets the host door and the student the plain one. An admin gets
     neither, ever: an adult quietly walking into a child's lesson is not a
     moderation feature, and an admin's access to what happened is the
     recording, watched through the player that logs who watched it. */
  const door =
    viewerRole === "teacher"
      ? current.hostRoomUrl
      : viewerRole === "student"
        ? current.roomUrl
        : null;

  /* Built here, per person, at render time. The url stored on the row is
     anonymous; this copy carries the metadata that lets the attendance webhook
     say which of our users just walked in. Null whenever the reader must not
     have one, so the string never reaches the HTML at all. */
  const joinUrl =
    blocked || simulated || !door
      ? null
      : roomUrlForViewer(door, {
          userId: user.id,
          role: viewerRole,
          displayName: user.name,
        });

  /* Only read once the lesson is over, and only for somebody allowed to be
     here. An install with no Whereby webhook secret has no attendance rows at
     all, so an empty list has to read as "we do not know", never as "nobody
     came". */
  const attendance = !blocked && finished ? await participantsForSession(id) : [];

  /* S7 groups. Every seat holder's name, for the teacher running the class
     and for admin oversight, never for a student to read off their
     classmates. A student sees only `bookingCount`, unchanged from before S7.
     Read whenever the reader is allowed to be here at all, not only once the
     lesson is over: a teacher checking who is coming BEFORE the class starts
     is the more common use, and a scheduled-but-unsold group occurrence
     legitimately has an empty roster. */
  const seatRoster = !blocked && viewerRole !== "student" ? await seatRosterForSession(id) : [];

  const title = gig?.title ?? "Your lesson";
  const dayLabel = bookingDateLabel(session.startsAt, timezone);
  const rangeLabel = bookingRangeLabel(session.startsAt, session.endsAt, timezone);
  const durationMinutes = Math.max(
    0,
    Math.round((session.endsAt.getTime() - session.startsAt.getTime()) / MS_PER_MINUTE),
  );

  /* The seven states, in an order the checks themselves depend on. "Finished"
     has to be tested before "unavailable": `ensureLessonRoom` refuses to build
     a room whose end has already passed, so an old lesson always comes back
     unavailable, and reading that as "not ready yet" would tell a student their
     room is coming when it closed a fortnight ago. */
  let main: ReactNode;

  if (blocked) {
    /* A student gets the three-way consent answer they already know from
       checkout and their account page. A teacher or an admin gets the reason
       that actually applies to them, because "a parent needs to approve this"
       is nonsense written to an adult. */
    main =
      viewerRole === "student" ? (
        <ConsentBlock user={user} />
      ) : (
        <AccessBlock suspended={suspended} viewerRole={viewerRole} />
      );
  } else if (cancelled) {
    main = (
      <CancelledBlock
        viewerRole={viewerRole}
        /* A cancelled lesson is a dead end, so the way out is somewhere they
           can do something: another teacher for a student, their own calendar
           for a teacher, the admin record for an admin. */
        onward={viewerRole === "student" ? FIND_A_LESSON : nextStep(viewerRole, id)}
      />
    );
  } else if (finished) {
    main = (
      <FinishedBlock
        attendance={attendance}
        userId={user.id}
        timezone={timezone}
        onward={nextStep(viewerRole, id)}
      />
    );
  } else if (viewerRole === "admin") {
    main = <AdminBlock sessionId={id} />;
  } else if (room?.status === "unavailable") {
    main = <NotReadyBlock />;
  } else if (simulated) {
    main = <SimulatedBlock />;
  } else if (!doorOpen) {
    main = (
      <WaitingBlock
        viewerRole={viewerRole}
        opensAt={new Date(opensAtMs).toISOString()}
        /* The countdown corrects the device clock against this. The server is
           the only thing that decides whether the door is open, so it has to
           be the clock the wait is measured on. */
        serverNow={now.toISOString()}
        initialLabel={countdownLabel(nowMs, opensAtMs)}
        opensAtLabel={bookingTimeLabel(new Date(opensAtMs), timezone)}
        startLabel={bookingTimeLabel(session.startsAt, timezone)}
      />
    );
  } else if (joinUrl) {
    main = (
      <LessonRoom
        joinUrl={joinUrl}
        /* Built here rather than in the client component, which never touches
           a url: the framed copy needs Whereby's `embed` flag or the room
           quietly refuses to run inside an iframe, and the new-tab fallback
           needs the plain one. */
        embedUrl={embedRoomUrl(joinUrl)}
        teacherName={teacher?.displayName ?? "your teacher"}
        startsAt={session.startsAt.toISOString()}
        endsAt={session.endsAt.toISOString()}
        timezone={timezone}
      />
    );
  } else {
    /* A room that reported ready but has no door for this reader. It should not
       happen, since `ensureLessonRoom` treats a half written row as no room at
       all, and if it ever does, "not ready yet" is the honest thing to say. */
    main = <NotReadyBlock />;
  }

  return (
    <>
      <PageHero
        eyebrow={
          viewerRole === "student"
            ? "Your lesson"
            : viewerRole === "teacher"
              ? "Teaching"
              : "Admin view"
        }
        title={title}
        copy={`${dayLabel}, ${rangeLabel}.`}
        breadcrumb="Lesson"
      >
        <p className="mt-8 text-[0.9rem] text-ink-500">
          <Link
            href={backHref(viewerRole, booking?.reference ?? null, id)}
            className="font-semibold text-brand-700 underline-offset-4 hover:underline"
          >
            {backLabel(viewerRole)}
          </Link>
        </p>
      </PageHero>

      <section className="py-16 lg:py-20">
        <div className="container-site">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="grid gap-6">
              {main}

              {/* Outside the state machine on purpose. It is a locked decision
                  that the recording notice is on screen in every single state,
                  including the ones with nothing to join, so it sits here where
                  no branch above can leave it out. */}
              <RecordingNotice />
            </div>

            <aside className="grid content-start gap-6">
              <Panel title="This lesson" action={<LessonStatusPill status={current.status} />}>
                <Rows>
                  <Row label="When" value={`${dayLabel}, ${rangeLabel}`} />
                  <Row label="Time zone" value={timezoneLabel(timezone)} />
                  <Row label="Length" value={`${durationMinutes} minutes`} />
                  {viewerRole === "student" ? (
                    <Row
                      label="Teacher"
                      value={
                        teacher?.slug ? (
                          <Link
                            href={`/teachers/${teacher.slug}`}
                            className="transition-colors hover:text-brand-700"
                          >
                            {teacher.displayName}
                          </Link>
                        ) : (
                          (teacher?.displayName ?? "Your teacher")
                        )
                      }
                    />
                  ) : (
                    <Row
                      label="Students booked"
                      value={bookingCount === 1 ? "1 student" : `${bookingCount} students`}
                    />
                  )}
                  {gig?.subject ? <Row label="Subject" value={gig.subject} /> : null}
                  {booking ? <Row label="Reference" value={booking.reference} /> : null}
                </Rows>

                <p className="pt-4 text-[0.85rem] leading-relaxed text-ink-500">
                  {timezoneNote(timezone)}
                </p>
              </Panel>

              {/* S7 groups. The seat holder list: for the teacher running the
                  class and for admin oversight only, never for a student, who
                  keeps seeing just the count above. Not blocked-gated in the
                  JSX itself, because `seatRoster` was already computed as `[]`
                  for anyone the gate above refused. */}
              {viewerRole !== "student" ? (
                <Panel title="Who's booked">
                  {seatRoster.length === 0 ? (
                    <Empty>
                      Nobody has booked a seat yet. That is expected for a class that was only
                      just scheduled.
                    </Empty>
                  ) : (
                    <ul className="grid gap-3">
                      {seatRoster.map((seat) => (
                        <SeatRow key={seat.bookingId} seat={seat} />
                      ))}
                    </ul>
                  )}
                </Panel>
              ) : null}

              {/* Not for an admin: they have the admin area for anything that
                  has gone wrong, and the sentence below is written for somebody
                  who is trying to get into a lesson. */}
              {viewerRole !== "admin" ? (
                <Panel title="If something goes wrong">
                  <p className="text-[0.9rem] leading-relaxed text-ink-700">
                    {viewerRole === "student"
                      ? "If you cannot get in, or the room will not load, tell us and we will help. Your teacher is looking at a page like this one, so they can see the same thing you can."
                      : "If the room will not load, or your student cannot get in, tell us and we will help. They are looking at a page like this one, so they can see the same thing you can."}
                  </p>
                  <ButtonLink href="/contact" variant="outline" size="sm" className="mt-5 w-full">
                    Contact us
                  </ButtonLink>

                  {/* Reporting is a different thing from asking for help, and
                      it goes somewhere different: a moderation queue with a 48
                      hour clock on it rather than an inbox. It sits under this
                      heading anyway, because this is where a person looks when
                      something has gone wrong, and a control they cannot find
                      is a control that does not exist. */}
                  <div className="mt-5 border-t border-line pt-5">
                    <p className="mb-4 text-[0.85rem] leading-relaxed text-ink-500">
                      If something happened in this lesson that was not right, tell us and a person
                      will look at it.
                    </p>
                    <ReportControl targetType="lesson" lessonSessionId={id} tone="button" />
                  </div>
                </Panel>
              ) : null}
            </aside>
          </div>
        </div>
      </section>
    </>
  );
}

/**
 * One row of the seat roster. Whatever the student's account name currently
 * is, or a plain fallback for a booking whose account has since been deleted:
 * `bookings.studentId` is `on delete set null`, so an old seat can outlive the
 * account that booked it.
 */
function SeatRow({ seat }: { seat: SeatRosterRow }) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas p-4">
      <span className="text-[0.9375rem] font-semibold text-ink-900">
        {seat.studentName ?? "Account no longer on file"}
      </span>
      <BookingStatusPill status={seat.status} />
    </li>
  );
}

/* ── The states ──────────────────────────────────────────────────────────── */

/**
 * Why this student cannot join yet.
 *
 * The same three-way answer, in the same order, that the account page and the
 * checkout page already give, so a student who is told one thing there is not
 * told something different here. `canBook()` refuses all three of these on its
 * own; they are told apart only so the reader gets the sentence that fits their
 * account rather than a single vague refusal.
 */
function ConsentBlock({ user }: { user: AuthUser }) {
  if (isSuspended(user)) {
    return (
      <Notice tone="warn" icon={CircleAlert} title="This account is suspended">
        <p>
          This account is suspended, so booking is closed. Lessons are closed with it. Reply to any
          email from us and we will explain where things stand.
        </p>
        <p className="mt-4">
          <ButtonLink href="/account" variant="outline" size="sm">
            Your account
          </ButtonLink>
        </p>
      </Notice>
    );
  }

  if (isRestricted(user)) {
    return (
      <Notice tone="warn" icon={Clock3} title="Waiting on a parent or guardian">
        <p>
          A parent or guardian needs to approve your account before you can book a lesson, and
          before you can join one.{" "}
          {user.parentEmail
            ? `We have emailed ${user.parentEmail} a link to approve it.`
            : "Your account page shows where that has got to."}
        </p>
        <p className="mt-4">
          This lesson is still booked and nothing is lost. The room will be here the moment the
          approval comes through.
        </p>
        <p className="mt-4">
          <ButtonLink href="/account" variant="outline" size="sm">
            Your account
          </ButtonLink>
        </p>
      </Notice>
    );
  }

  /* Not a state signup can produce: it means a row reached the database with no
     recorded consent at all. Saying so plainly beats a vague refusal. */
  return (
    <Notice tone="warn" icon={CircleAlert} title="We still need to finish setting this up">
      <p>
        Your consent details are not recorded, so booking stays switched off, and joining a lesson
        with it. Get in touch and we will sort it out, and nothing is lost in the meantime.
      </p>
      <p className="mt-4">
        <ButtonLink href="/contact" variant="outline" size="sm">
          Contact us
        </ButtonLink>
      </p>
    </Notice>
  );
}

/**
 * Why an adult cannot get in.
 *
 * Two reasons reach here, and they are told apart because the answer to "what
 * do I do now" is different. A suspended account is a conversation with us. A
 * teaching account that is no longer approved is a lesson somebody else has to
 * pick up, today, and the honest thing is to say so rather than leave a teacher
 * refreshing a page that will never open.
 *
 * Neither one says which lesson, who booked it, or anything about the student.
 * Somebody the platform has just taken down does not need a roster.
 */
function AccessBlock({
  suspended,
  viewerRole,
}: {
  suspended: boolean;
  viewerRole: LessonViewerRole;
}) {
  if (suspended) {
    return (
      <Notice tone="warn" icon={CircleAlert} title="This account is suspended">
        <p>
          This account is suspended, so lessons are closed with it. Reply to any email from us and
          we will explain where things stand.
        </p>
        <p className="mt-4">
          <ButtonLink href="/contact" variant="outline" size="sm">
            Contact us
          </ButtonLink>
        </p>
      </Notice>
    );
  }

  return (
    <Notice tone="warn" icon={ShieldCheck} title="This teaching account is not active">
      <p>
        {viewerRole === "teacher"
          ? "Your teaching account is not approved at the moment, so lesson rooms are closed. Any lesson still on your calendar needs to be handled by us rather than taught."
          : "This account cannot open lesson rooms at the moment."}
      </p>
      <p className="mt-4">
        Get in touch and we will tell you where this stands and what happens to the lessons that
        are already booked.
      </p>
      <p className="mt-4">
        <ButtonLink href="/contact" variant="outline" size="sm">
          Contact us
        </ButtonLink>
      </p>
    </Notice>
  );
}

function CancelledBlock({
  viewerRole,
  onward,
}: {
  viewerRole: LessonViewerRole;
  onward: Onward;
}) {
  return (
    <Notice tone="info" icon={Info} title="This lesson was cancelled">
      <p>
        {viewerRole === "student"
          ? "There is no room for this one. The time has gone back on your teacher's calendar, and you can book another whenever you are ready."
          : "There is no room for this one. The time is back on the calendar and open for other students."}
      </p>
      <p className="mt-4">
        <ButtonLink href={onward.href} variant="outline" size="sm">
          {onward.label}
        </ButtonLink>
      </p>
    </Notice>
  );
}

/**
 * After the lesson.
 *
 * Calm on purpose. There is nothing to press and nothing to fix, so the page
 * says what happened and where to go next, and stops. The attendance lines are
 * only shown when the webhook actually recorded something; the count is given
 * as a number rather than a list of names, because the other people in a group
 * lesson are somebody else's children.
 */
function FinishedBlock({
  attendance,
  userId,
  timezone,
  onward,
}: {
  attendance: LessonParticipantRow[];
  userId: string;
  timezone: string;
  onward: Onward;
}) {
  const joins = attendance.filter((row) => row.joinedAt !== null);
  const mine = joins.find((row) => row.userId === userId) ?? null;
  /* Distinct people, falling back to the row id for a participant who joined
     without metadata, so an unidentified guest still counts as one person. */
  const attended = new Set(joins.map((row) => row.userId ?? row.id)).size;

  return (
    <Panel title="This lesson has finished">
      <p className="text-[0.9375rem] leading-relaxed text-ink-700">
        The room closed {ROOM_GRACE_MINUTES} minutes after the end time, so there is nothing to
        join here now.
      </p>

      {mine?.joinedAt ? (
        <p className="mt-4 text-[0.9rem] leading-relaxed text-ink-500">
          You joined at {bookingTimeLabel(mine.joinedAt, timezone)}
          {mine.leftAt ? ` and left at ${bookingTimeLabel(mine.leftAt, timezone)}` : ""}.
          {attended > 1 ? ` ${attended} people were in this lesson.` : ""}
        </p>
      ) : null}

      <p className="mt-6">
        <ButtonLink href={onward.href} variant="outline" size="sm">
          {onward.label}
        </ButtonLink>
      </p>
    </Panel>
  );
}

/**
 * The room could not be set up.
 *
 * Says nothing about why. Whereby's own error text is written for whoever is
 * holding the api key, not for a fourteen year old with a lesson in ten
 * minutes, and it can carry status codes and provider detail that mean nothing
 * here. The real message is on the server log and in an `audit_log` row.
 */
function NotReadyBlock() {
  return (
    <Notice tone="warn" icon={CircleAlert} title="The room is not ready yet">
      <p>
        We could not open the lesson room just now. This usually sorts itself out on its own, so
        give the page a refresh in a minute or two.
      </p>
      <p className="mt-4">
        If it still will not open when your lesson is due to start, contact us straight away and we
        will get you in or sort the lesson out with your teacher.
      </p>
      <p className="mt-4">
        <ButtonLink href="/contact" variant="outline" size="sm">
          Contact us
        </ButtonLink>
      </p>
    </Notice>
  );
}

/**
 * The keyless placeholder.
 *
 * With no `WHEREBY_API_KEY` the room columns hold an address on the reserved
 * `.invalid` domain, which exists so that nothing anywhere can frame or resolve
 * it by accident. That is why this is a card of words rather than a disabled
 * embed: there is deliberately nothing to put in an iframe or behind a link.
 */
function SimulatedBlock() {
  return (
    <Notice tone="warn" icon={Info} title="Video is not configured on this site">
      <p>
        This lesson has a stand-in room rather than a real one, because no video provider is set up
        here yet. Everything else about the booking is real, and the lesson room appears on this
        page as soon as the provider keys are in place.
      </p>
      <p className="mt-4">
        If you are seeing this on the live site, please tell us, because it means something is
        missing on our side rather than yours.
      </p>
    </Notice>
  );
}

/** An admin looking at a lesson that has not happened yet. */
function AdminBlock({ sessionId }: { sessionId: string }) {
  return (
    <Notice tone="info" icon={ShieldCheck} title="Admins do not join lessons">
      <p>
        This lesson has not finished yet. Admins are deliberately given no door into a live lesson:
        the record of what happens in one is its recording, which is played from the admin area and
        logged against whoever plays it.
      </p>
      <p className="mt-4">
        <ButtonLink href={`/admin/sessions/${sessionId}`} variant="outline" size="sm">
          Open this lesson in admin
        </ButtonLink>
      </p>
    </Notice>
  );
}

/**
 * Before the door opens.
 *
 * The countdown is a client component and this is the only state that renders
 * it, which matters: it calls `router.refresh()` when the door opens, and a
 * refresh firing while the call is on screen could remount the iframe and drop
 * somebody out of their lesson.
 */
function WaitingBlock({
  viewerRole,
  opensAt,
  serverNow,
  initialLabel,
  opensAtLabel,
  startLabel,
}: {
  viewerRole: LessonViewerRole;
  opensAt: string;
  serverNow: string;
  initialLabel: string;
  opensAtLabel: string;
  startLabel: string;
}) {
  return (
    <Panel title="Your lesson room">
      <p className="text-[0.9375rem] leading-relaxed text-ink-700">
        The room opens{" "}
        <LessonCountdown opensAt={opensAt} serverNow={serverNow} initialLabel={initialLabel} />, at{" "}
        {opensAtLabel}, and the lesson itself starts at {startLabel}. You can leave this page open:
        it turns into the lesson room on its own, so there is nothing to click and nothing to keep
        an eye on.
      </p>

      <div className="mt-6 border-t border-line pt-6">
        <p className="flex items-center gap-2 text-[0.9rem] font-semibold text-ink-900">
          <CalendarCheck className="size-4 text-brand-600" />
          {viewerRole === "teacher" ? "Before your student arrives" : "While you wait"}
        </p>
        <ul className="mt-4 grid gap-3 text-[0.9rem] leading-relaxed text-ink-700">
          <li className="flex gap-3">
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-400" />
            <span>
              {viewerRole === "teacher"
                ? "Find a quiet spot with a table, and have whatever you are teaching from open and ready."
                : "Find a quiet spot with a table, and have your books, a pen and some paper next to you."}
            </span>
          </li>
          <li className="flex gap-3">
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-400" />
            <span>
              Headphones make a real difference. They stop the sound echoing back and make it much
              easier to hear each other.
            </span>
          </li>
          <li className="flex gap-3">
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-400" />
            <span>
              Check your camera and microphone still work if you have not used them for a while.
              Whichever browser you are in will ask permission when you go in.
            </span>
          </li>
          <li className="flex gap-3">
            <span className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-400" />
            <span>
              A wired connection or a strong wifi signal holds up better than a phone hotspot, and
              closing other tabs helps more than you would think.
            </span>
          </li>
        </ul>
      </div>

      <p className="mt-6 flex items-start gap-2 text-[0.85rem] leading-relaxed text-ink-500">
        <LifeBuoy className="mt-0.5 size-4 shrink-0 text-ink-400" />
        {viewerRole === "teacher"
          ? "Your door opens an hour early so you can set up before anybody arrives."
          : "Nothing to install and no link to keep track of. This page is the lesson."}
      </p>
    </Panel>
  );
}

/* ── Small helpers, local to this page ───────────────────────────────────── */

/** Where a reader goes from a lesson that is over or was called off. */
type Onward = { href: string; label: string };

const FIND_A_LESSON: Onward = { href: "/teachers", label: "Find a lesson" };

/**
 * The onward step that fits this reader.
 *
 * An admin must never be sent to `/teacher/bookings`: they are not the teacher,
 * and that page reads their own schedule, which for most admins is empty.
 */
function nextStep(viewerRole: LessonViewerRole, sessionId: string): Onward {
  if (viewerRole === "teacher") return { href: "/teacher/bookings", label: "Your schedule" };
  if (viewerRole === "admin") {
    return { href: `/admin/sessions/${sessionId}`, label: "Open this lesson in admin" };
  }
  return { href: "/account/bookings", label: "Your lessons" };
}

function backHref(
  viewerRole: LessonViewerRole,
  reference: string | null,
  sessionId: string,
): string {
  if (viewerRole === "teacher") return "/teacher/bookings";
  if (viewerRole === "admin") return `/admin/sessions/${sessionId}`;
  return reference ? `/account/bookings/${reference}` : "/account/bookings";
}

function backLabel(viewerRole: LessonViewerRole): string {
  if (viewerRole === "teacher") return "Back to your schedule";
  if (viewerRole === "admin") return "Back to this lesson in admin";
  return "Back to this booking";
}
