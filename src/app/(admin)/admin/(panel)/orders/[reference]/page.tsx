import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ChevronLeft } from "lucide-react";

import { CancelOrderSessionForm, ScheduleSessionForm } from "@/components/admin/schedule-session-form";
import type { CalendarDay } from "@/components/admin/teacher-availability-calendar";
import { HoursRing } from "@/components/orders/hours-ring";
import { ButtonLink } from "@/components/ui/button";
import { Empty, Panel, Pill, Row, Rows } from "@/components/ui/panel";
import {
  adminOrderByReference,
  orderSessionsForOrder,
  teacherCalendarWindow,
} from "@/lib/admin-scheduling-queries";
import { requireAdmin } from "@/lib/admin-session";
import {
  MAX_HORIZON_DAYS,
  generateTeacherSlots,
  isValidTimezone,
  serialiseSlotMap,
} from "@/lib/booking/slots";
import { formatMinor } from "@/lib/money";
import { teachersForCourse } from "@/lib/teacher-subjects-queries";

/**
 * One order: what was bought, its hours-ring, its scheduled sessions, and -
 * for a paid order with hours still to give out - the teacher-availability
 * calendar and scheduler.
 *
 * Layout lifted from `/admin/payments/transfers/[id]/page.tsx`'s two-column
 * split, which itself borrowed the pattern from `/admin/reports/[id]`: a
 * main column for reading, an aside for acting.
 */

export const metadata: Metadata = { title: "Order" };

const STATUS_LABEL: Record<string, string> = {
  pending_payment: "Awaiting payment",
  pending_slip_review: "Bank transfer, under review",
  paid: "Paid",
  slip_rejected: "Bank transfer not accepted",
  cancelled: "Cancelled",
  refunded: "Refunded",
};

function statusTone(status: string): "neutral" | "ok" | "warn" | "muted" {
  if (status === "paid") return "ok";
  if (status === "cancelled" || status === "refunded" || status === "slip_rejected") return "muted";
  return "warn";
}

const SESSION_STATUS_LABEL: Record<string, string> = {
  held: "Held",
  booked: "Booked",
  completed: "Completed",
  cancelled: "Cancelled",
};

function sessionStatusTone(status: string): "neutral" | "ok" | "warn" | "muted" {
  if (status === "booked" || status === "completed") return "ok";
  if (status === "cancelled") return "muted";
  return "warn";
}

/**
 * One page of the calendar, in days, and the ONLY number that bounds it.
 *
 * It is deliberately one number now, where it used to be two. This constant
 * bounded the FETCH alone: `teacherCalendarWindow` loaded three weeks of
 * `order_sessions` occupancy and availability exceptions, and then
 * `generateTeacherSlots` - which takes no date range at all - painted
 * `policy.horizonDays + 3` days, about 63 for a default profile. Every day
 * past the twenty-first was drawn without knowing which sessions were already
 * booked on it or which days the teacher had blocked, so the grid offered
 * times that were already taken. Nothing was ever double booked, because
 * `scheduleOrderSessionAction` re-reads a window around the picked slot and
 * `isSlotBookable` refuses - but the admin met "That time is no longer free"
 * on a slot the panel had just shown as free, with nothing on screen
 * explaining why, and could hit it again and again. The old comment here
 * claimed this bound stopped the slot engine enumerating a whole horizon; it
 * never did, because the engine has never read this number.
 *
 * So the fetch and the render now both derive from ONE from/to pair built
 * from this constant, below. Keep them one. Widen the render, or narrow the
 * fetch, and the panel is straight back to advertising slots whose occupancy
 * nobody loaded.
 *
 * Fourteen days, not seven and not twenty-one. The client's cadence is
 * weekly, so a fortnight shows the same weekday twice and an admin arranging
 * "same time next week" can see both without paging; a week would make a six
 * week plan six page loads; three weeks is a third more day cards, and card
 * height is exactly what the one-hour default already made worse (a shorter
 * session yields more start times per day). Weeks four to six are reached by
 * paging with the Earlier / Later buttons rather than by loading them all.
 */
const WINDOW_DAYS = 14;

/** How far the window may be pushed out. `MAX_HORIZON_DAYS` is the slot
    engine's own ceiling on any teacher's `bookingHorizonDays`, so a page past
    this one can hold no bookable start whosever calendar it is - and without
    a clamp a hand-edited `?windowOffset=99999` would ask the engine to
    enumerate that many days before returning nothing. */
const MAX_WINDOW_OFFSET = Math.ceil(MAX_HORIZON_DAYS / WINDOW_DAYS);

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * What the panel pre-selects when the URL names no hours of its own.
 *
 * It used to be `hours.available` - every remaining hour, already chosen -
 * so the very first click on a time slot swallowed the whole order. That is
 * precisely what happened to the client: six purchased hours went into one
 * session, because the largest possible booking was also the least effort.
 * One hour is the default instead. It is the unit a course is priced in
 * (`courses.price_<ccy>` is a per-hour rate), it is the weekly cadence the
 * client described wanting, and it is small enough that getting it wrong
 * costs one correction rather than the entire order. `Math.min` is what
 * covers the tail of an order: with half an hour left, defaulting to an hour
 * would pre-select an amount `scheduleOrderSessionAction` refuses outright.
 *
 * The rejected alternative was leaving the default alone and merely making
 * the number input easier to find. It does not answer the defect: the
 * complaint is that the destructive outcome is the DEFAULT, not that the
 * smaller one is impossible. Booking everything is still one click, on the
 * "All N left" quick pick. Undo this line and a first click on a fresh order
 * consumes the whole order again.
 */
const DEFAULT_PICK_HOURS = 1;

export default async function AdminOrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ reference: string }>;
  searchParams: Promise<{
    teacherProfileId?: string;
    hours?: string;
    hoursPick?: string;
    windowOffset?: string;
    windowShift?: string;
  }>;
}) {
  /* Repeated from the layout on purpose. A page rendered on its own, or a
     layout that stops being reached, must still refuse. This `requireAdmin` is
     admin-session's, which reads the admin cookie against admin_users; the
     public session module's function of the same name is gone, and an import
     that drifts back to it would reopen the panel to any public account. */
  await requireAdmin("/admin");

  const { reference } = await params;
  const detail = await adminOrderByReference(reference);
  if (!detail) notFound();

  const { order, courseName, courseId, studentName, studentEmail, hours } = detail;
  const {
    teacherProfileId: teacherParam,
    hours: hoursParam,
    hoursPick: hoursPickParam,
    windowOffset: windowOffsetParam,
    windowShift: windowShiftParam,
  } = await searchParams;

  const teachers = order.status === "paid" && hours.available > 0 ? await teachersForCourse(courseId) : [];

  const selectedTeacherProfileId =
    teacherParam && teachers.some((teacher) => teacher.teacherProfileId === teacherParam)
      ? teacherParam
      : (teachers[0]?.teacherProfileId ?? null);

  /* Two names for one number, and reading them in this order is load
     bearing. The filter row is one `method="get"` form carrying both the
     hours NUMBER INPUT (`hours`) and the quick-pick submit buttons
     (`hoursPick`), and a submit button contributes its name and value only
     when it is the button that was pressed. Naming those buttons `hours` as
     well would put two `hours` entries in one submission - the input's stale
     value and the pressed button's - and leave which of them wins to the
     order the browser happened to serialise them in. A second name, read
     first, makes the pressed button unambiguous; and because an unpressed
     button submits nothing, a later edit to the number input arrives with no
     `hoursPick` at all and the typed value takes over again with no state
     anywhere to clear. Collapse these two onto one name and a quick pick
     becomes a coin toss against whatever the input last held. */
  const requestedHours = Number(hoursPickParam ?? hoursParam);
  const pickHours =
    hours.available > 0
      ? Number.isFinite(requestedHours) && requestedHours > 0
        ? Math.min(requestedHours, hours.available)
        : Math.min(DEFAULT_PICK_HOURS, hours.available)
      : 0;

  /* Which page of the calendar to show, as a whole-`WINDOW_DAYS` offset from
     now. Two names for one number again, for exactly the reason the hours
     pair above gives: `windowOffset` is a hidden input in the filter row
     carrying where the grid currently is, and `windowShift` is contributed
     only by whichever of the Earlier / Later submit buttons was actually
     pressed. Naming those buttons `windowOffset` as well would put two
     `windowOffset` entries in one submission and leave which wins to
     serialisation order. Reading a base plus a delta also means the quick
     picks and the teacher select carry the hidden value untouched, so
     changing hours or teacher stays on the week the admin was looking at
     instead of snapping back to today. */
  const currentOffset = Number(windowOffsetParam);
  const offsetShift = Number(windowShiftParam);
  const windowOffset = Math.min(
    MAX_WINDOW_OFFSET,
    Math.max(
      0,
      (Number.isFinite(currentOffset) ? Math.floor(currentOffset) : 0) +
        (Number.isFinite(offsetShift) ? Math.trunc(offsetShift) : 0),
    ),
  );

  const now = new Date();
  /* THE pair. Everything below - what is loaded and what is drawn - is
     derived from these two instants and from nothing else. */
  const windowFrom = new Date(now.getTime() + windowOffset * WINDOW_DAYS * DAY_MS);
  const windowTo = new Date(windowFrom.getTime() + WINDOW_DAYS * DAY_MS);

  let days: CalendarDay[] = [];
  /* The zone the grid's own labels are in, so the window's date range can be
     named in the same clock. Guarded the way the engine guards it, because an
     unreadable zone string reaching `toLocaleDateString` is a RangeError that
     would take the whole page down. */
  let calendarTimezone = "UTC";
  /* This teacher's own `bookingHorizonDays`, once it is known, so "Later" can
     stop at the last window that can hold anything rather than offering pages
     the engine will always answer empty. `MAX_HORIZON_DAYS` until then, which
     is the widest any teacher may be, so nothing is hidden before we know. */
  let horizonDays = MAX_HORIZON_DAYS;

  if (selectedTeacherProfileId && pickHours > 0) {
    const durationMinutes = Math.round(pickHours * 60);

    /* The fetch is padded OUTWARD from the rendered window at both ends, and
       never inward. A day at the near end because a slot's day key is a
       calendar date in the teacher's zone while these bounds are instants;
       a day plus one session's own length at the far end because
       `teacherCalendarWindow` finds an occupying session with
       `starts_at < to`, so a session starting just past `windowTo` can still
       overlap the last slot this page draws. Padding outward can only ever
       mean knowing about occupancy that is not drawn. Padding inward is the
       exact defect this window exists to close. */
    const fetchFrom = new Date(windowFrom.getTime() - DAY_MS);
    const fetchTo = new Date(windowTo.getTime() + durationMinutes * 60_000 + DAY_MS);

    const window = await teacherCalendarWindow(selectedTeacherProfileId, fetchFrom, fetchTo);
    if (window) {
      calendarTimezone = isValidTimezone(window.profile.timezone)
        ? window.profile.timezone
        : "UTC";
      horizonDays = window.policy.horizonDays;
      /* The same slot engine the public one-to-one grid uses
         (`generateTeacherSlots`, `src/lib/booking/slots.ts`), fed this
         teacher's own real availability plus `order_sessions` occupancy
         rather than `booking_holds` occupancy - see `teacherCalendarWindow`'s
         own doc comment. Admin sees times in the teacher's own zone, since
         that is whose calendar is being read. */
      const map = generateTeacherSlots({
        teacherTimezone: window.profile.timezone,
        studentTimezone: window.profile.timezone,
        rules: window.rules,
        exceptions: window.exceptions,
        busy: window.busy,
        durationMinutes,
        policy: {
          ...window.policy,
          /* The engine has no date range; its only far-end bound is
             `now + horizonDays`. Narrowing that to the end of THIS page is
             what stops it enumerating - and this panel painting - days whose
             occupancy was never loaded. `Math.min` can only narrow, never
             widen a teacher's own horizon, so a page beyond it renders empty,
             which is the honest answer rather than a grid of times the action
             would refuse. */
          horizonDays: Math.min(window.policy.horizonDays, (windowOffset + 1) * WINDOW_DAYS),
        },
        now,
      });

      const fromMs = windowFrom.getTime();
      const toMs = windowTo.getTime();

      days = Object.entries(serialiseSlotMap(map))
        .map(([dateKey, slots]) => {
          const [year, month, day] = dateKey.split("-").map(Number);
          const dateLabel = new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-NZ", {
            weekday: "short",
            day: "numeric",
            month: "short",
            timeZone: "UTC",
          });
          return {
            dateKey,
            dateLabel,
            /* The near end of the window, which the horizon clamp above
               cannot express at all (the engine always starts at `now`), and
               a second guard on the far end. Compared as instants rather than
               by day key, because a day key is a calendar date in the
               teacher's zone while these bounds are moments. */
            slots: slots
              .filter((slot) => {
                const startMs = Date.parse(slot.start);
                return startMs >= fromMs && startMs < toMs;
              })
              .map((slot) => ({ startISO: slot.start, label: slot.label })),
          };
        })
        .filter((day) => day.slots.length > 0);
    }
  }

  /* Which fortnight the grid is actually showing, said out loud, because a
     window that can be paged has to name itself or the admin cannot tell a
     quiet week from the wrong week. `windowTo` is exclusive, so the label
     names the last day inside it. */
  const windowDayFormat: Intl.DateTimeFormatOptions = {
    day: "numeric",
    month: "short",
    timeZone: calendarTimezone,
  };
  const windowLabel = `${windowFrom.toLocaleDateString(
    "en-NZ",
    windowDayFormat,
  )} to ${new Date(windowTo.getTime() - 1).toLocaleDateString("en-NZ", windowDayFormat)}`;

  const sessions = await orderSessionsForOrder(order.id);

  return (
    <>
      <Link
        href="/admin/orders"
        className="inline-flex items-center gap-1.5 text-[0.85rem] font-semibold text-ink-500 transition-colors hover:text-ink-900"
      >
        <ChevronLeft className="size-4" /> Back to orders
      </Link>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        {/* The page's own <h1>: the S13 shell's topbar replaced the hero
            band that used to carry the section's only one, above every page. */}
        <h1 className="text-[clamp(1.5rem,3vw,2rem)]">{courseName}</h1>
        <Pill tone={statusTone(order.status)}>{STATUS_LABEL[order.status] ?? order.status}</Pill>
      </div>
      <p className="mt-2 text-[0.9rem] text-ink-500">
        {order.reference} · {studentName ?? "Account no longer on file"}
        {studentEmail ? ` (${studentEmail})` : ""}
      </p>

      <div className="mt-7 grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
        <div className="grid content-start gap-6">
          <Panel title="Order">
            <Rows>
              <Row label="Course" value={courseName} />
              <Row label="Hours purchased" value={String(order.hoursPurchased)} />
              <Row label="Total" value={formatMinor(order.amountMinor, order.currency)} />
              {order.comment ? <Row label="Student's note" value={order.comment} /> : null}
            </Rows>
          </Panel>

          <Panel title="Hours">
            <HoursRing
              held={hours.held}
              booked={hours.booked}
              completed={hours.completed}
              available={hours.available}
              totalHours={order.hoursPurchased}
            />
          </Panel>

          <Panel title="Sessions">
            {sessions.length === 0 ? (
              <Empty>No sessions have been scheduled against this order yet.</Empty>
            ) : (
              <ul className="divide-y divide-line">
                {sessions.map((session) => (
                  <li key={session.id} className="grid gap-3 py-4 first:pt-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-[0.9375rem] font-semibold text-ink-900">
                          {session.startsAt.toLocaleString("en-NZ", {
                            dateStyle: "medium",
                            timeStyle: "short",
                            timeZone: session.timezone,
                          })}
                        </p>
                        <p className="mt-1 text-[0.8rem] text-ink-500">
                          {session.teacherName ?? "Teacher no longer on file"} · {session.hours} hour
                          {session.hours === 1 ? "" : "s"}
                        </p>
                      </div>
                      <Pill tone={sessionStatusTone(session.status)}>
                        {SESSION_STATUS_LABEL[session.status] ?? session.status}
                      </Pill>
                    </div>
                    {session.status === "cancelled" && session.cancellationReason ? (
                      <p className="text-[0.8rem] text-ink-400">{session.cancellationReason}</p>
                    ) : null}
                    {session.status === "held" || session.status === "booked" ? (
                      <CancelOrderSessionForm orderSessionId={session.id} reference={reference} />
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <aside className="pin-tall grid content-start gap-6">
          {order.status === "pending_slip_review" ? (
            <Panel title="Waiting on a slip decision">
              <p className="text-[0.9rem] text-ink-500">
                This order is a bank transfer still under review. Scheduling opens once the slip is
                decided.
              </p>
              <ButtonLink
                href={`/admin/payments/transfers/${order.id}`}
                variant="outline"
                size="sm"
                className="mt-4"
              >
                Review the slip
              </ButtonLink>
            </Panel>
          ) : order.status !== "paid" ? (
            <Panel title="Nothing to schedule">
              <p className="text-[0.9rem] text-ink-500">
                This order is not marked paid, so there are no hours to assign yet.
              </p>
            </Panel>
          ) : hours.available <= 0 ? (
            <Panel title="Fully scheduled">
              <p className="text-[0.9rem] text-ink-500">
                Every purchased hour on this order already has a session against it.
              </p>
            </Panel>
          ) : teachers.length === 0 ? (
            /* Where this sends an admin is the whole value of the panel, and it
               used to send them nowhere: the copy read "the course's page under
               Subjects &amp; pricing", and /admin/subjects has no teacher
               assignment on it at all. The only writer of a teacher-to-course
               link is the Subjects panel on /admin/teachers/<id>, so that is
               where somebody who hits this wall actually has to go. Availability
               is named too, because it is the very next wall: teachersForCourse
               only asks for the link, so a teacher with no availability rules
               appears in the picker and then offers no times. */
            <Panel title="Schedule a session">
              <p className="text-[0.9rem] text-ink-500">
                No teacher is assigned to this course yet. Open a teacher under Applications, add
                this course in their Subjects panel, then come back here. They also need their own
                availability set before any time can be picked.
              </p>
              <ButtonLink
                href="/admin/teachers?status=approved"
                variant="outline"
                size="sm"
                className="mt-4"
              >
                Go to applications
              </ButtonLink>
            </Panel>
          ) : (
            <Panel title="Schedule a session">
              <ScheduleSessionForm
                orderId={order.id}
                reference={reference}
                teachers={teachers}
                selectedTeacherProfileId={selectedTeacherProfileId}
                hours={pickHours}
                maxHours={hours.available}
                days={days}
                windowOffset={windowOffset}
                windowLabel={windowLabel}
                canPageLater={
                  windowOffset < MAX_WINDOW_OFFSET &&
                  (windowOffset + 1) * WINDOW_DAYS < horizonDays
                }
              />
            </Panel>
          )}
        </aside>
      </div>
    </>
  );
}
