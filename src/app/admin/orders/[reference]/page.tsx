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
import { generateTeacherSlots, serialiseSlotMap } from "@/lib/booking/slots";
import { formatMinor } from "@/lib/money";
import { requireAdmin } from "@/lib/session";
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

/** Three weeks is generous against every teacher's own `bookingHorizonDays`
    default (60) without asking the slot engine to enumerate a whole
    horizon just to fill a scheduling panel. */
const WINDOW_DAYS = 21;

export default async function AdminOrderDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ reference: string }>;
  searchParams: Promise<{ teacherProfileId?: string; hours?: string }>;
}) {
  /* Repeated from the layout on purpose. A page rendered on its own, or a
     layout that stops being reached, must still refuse. */
  await requireAdmin("/admin");

  const { reference } = await params;
  const detail = await adminOrderByReference(reference);
  if (!detail) notFound();

  const { order, courseName, courseId, studentName, studentEmail, hours } = detail;
  const { teacherProfileId: teacherParam, hours: hoursParam } = await searchParams;

  const teachers = order.status === "paid" && hours.available > 0 ? await teachersForCourse(courseId) : [];

  const selectedTeacherProfileId =
    teacherParam && teachers.some((teacher) => teacher.teacherProfileId === teacherParam)
      ? teacherParam
      : (teachers[0]?.teacherProfileId ?? null);

  const requestedHours = Number(hoursParam);
  const pickHours =
    hours.available > 0
      ? Number.isFinite(requestedHours) && requestedHours > 0
        ? Math.min(requestedHours, hours.available)
        : hours.available
      : 0;

  let days: CalendarDay[] = [];

  if (selectedTeacherProfileId && pickHours > 0) {
    const now = new Date();
    const to = new Date(now.getTime() + WINDOW_DAYS * 24 * 60 * 60 * 1000);

    const window = await teacherCalendarWindow(selectedTeacherProfileId, now, to);
    if (window) {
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
        durationMinutes: Math.round(pickHours * 60),
        policy: window.policy,
        now,
      });

      days = Object.entries(serialiseSlotMap(map)).map(([dateKey, slots]) => {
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
          slots: slots.map((slot) => ({ startISO: slot.start, label: slot.label })),
        };
      });
    }
  }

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
        <h2 className="text-[1.375rem] sm:text-[1.5rem]">{courseName}</h2>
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
            <Panel title="Schedule a session">
              <p className="text-[0.9rem] text-ink-500">
                No teacher is assigned to this course yet. Add one from the course&rsquo;s page under
                Subjects &amp; pricing before a session can be scheduled.
              </p>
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
              />
            </Panel>
          )}
        </aside>
      </div>
    </>
  );
}
