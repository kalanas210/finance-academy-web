import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CalendarDays, CircleAlert, Info } from "lucide-react";

import {
  bookingDateLabel,
  bookingRangeLabel,
  refundOutlook,
  timezoneNote,
} from "@/components/bookings/booking-list";
import { BookingStatusPill } from "@/components/bookings/booking-status-pill";
import { CancelPanel } from "@/components/bookings/cancel-panel";
import { MessageTeacherButton } from "@/components/chat/message-teacher-button";
import { ReschedulePanel } from "@/components/bookings/reschedule-panel";
import { PageHero } from "@/components/layout/page-hero";
import { Button, ButtonLink } from "@/components/ui/button";
import { Notice, Panel, Row, Rows } from "@/components/ui/panel";
import { waiveCancellationFeeAction } from "@/lib/booking-actions";
import { bookingByReference, type BookingDetail } from "@/lib/booking-queries";
import type { CheckoutProvider } from "@/lib/booking/api-types";
import { evaluateBookingChange, FREE_WINDOW_HOURS } from "@/lib/booking/policy";
import { timezoneLabel } from "@/lib/booking/timezones";
import { lessonPath } from "@/lib/lessons/room";
import { formatMinor } from "@/lib/money";
import { requireUser } from "@/lib/session";
import { profileForUser } from "@/lib/teacher-queries";

/**
 * One booking, and everything you can do to it.
 *
 * The page reads through `bookingByReference`, which answers null unless the
 * viewer is this booking's student, its teacher, or an admin, and a null
 * becomes a 404. It is deliberately not a 403: a page that said "forbidden" for
 * a real reference and "not found" for an invented one would confirm which
 * references exist, and a reference is short enough to guess at.
 *
 * Every decision about cancelling and moving comes from `evaluateBookingChange`
 * and is rendered, never re-derived. The actions run the same evaluation again
 * before they write, so what this page shows and what the server will actually
 * do are the same answer computed twice, not two answers.
 */

export const metadata: Metadata = {
  title: "Your booking",
  robots: { index: false, follow: false },
};

export default async function BookingDetailPage({
  params,
}: {
  /* A Promise, as every dynamic segment is in this version of Next. Spelled out
     rather than taken from the global `PageProps` helper, matching the other
     dynamic pages in this app: that helper is generated from the routes the dev
     server has compiled, and a route behind the account proxy has not been
     compiled the first time anyone type-checks it. */
  params: Promise<{ reference: string }>;
}) {
  const { reference } = await params;
  const user = await requireUser(`/account/bookings/${reference}`);
  const profile = await profileForUser(user.id);

  const detail = await bookingByReference(reference, {
    userId: user.id,
    isAdmin: Boolean(user.isAdmin),
    teacherProfileId: profile?.id ?? null,
  });

  if (!detail) notFound();

  const { booking, gig, payment, teacher, student, viewerRole } = detail;
  const now = new Date();
  const provider = providerOf(detail);

  const cancelOutcome = evaluateBookingChange({
    now,
    startsAt: booking.startsAt,
    actor: viewerRole,
    intent: "cancel",
    status: booking.status,
    amountMinor: booking.amountMinor ?? 0,
    feeWaived: booking.feeWaived,
  });

  const rescheduleOutcome = evaluateBookingChange({
    now,
    startsAt: booking.startsAt,
    actor: viewerRole,
    intent: "reschedule",
    status: booking.status,
    amountMinor: booking.amountMinor ?? 0,
    feeWaived: booking.feeWaived,
  });

  const moneyLine = refundOutlook(
    provider,
    cancelOutcome.refundMinor,
    cancelOutcome.forfeitMinor,
    booking.currency,
  );

  const title = gig?.title ?? booking.packageLabel ?? "Your lesson";
  const dayLabel = bookingDateLabel(booking.startsAt, booking.timezone);
  const rangeLabel = bookingRangeLabel(booking.startsAt, booking.endsAt, booking.timezone);
  const durationMinutes = Math.max(
    0,
    Math.round((booking.endsAt.getTime() - booking.startsAt.getTime()) / 60_000),
  );

  const cancelled = booking.status === "cancelled" || booking.status === "refunded";

  /* Offered only while the booking is live. `lessonPath` answers "" when there
     is no session row, which is only true of a legacy guest booking from the
     retired wizard, and a link to "/lessons/" would be a 404 dressed up as an
     invitation. A cancelled lesson's page still renders, but pointing somebody
     at a door that has been taken off its hinges reads as an offer. */
  const lessonHref = cancelled ? "" : lessonPath(detail.session?.id);

  /* Whether a waiver is worth offering is the policy's answer to a different
     question: what would happen if this booking's STUDENT tried to cancel right
     now? `waivable` is true exactly when that would cost them the payment and a
     teacher could still let it through. */
  const canOfferWaiver =
    (viewerRole === "teacher" || viewerRole === "admin") &&
    !booking.feeWaived &&
    evaluateBookingChange({
      now,
      startsAt: booking.startsAt,
      actor: "student",
      intent: "cancel",
      status: booking.status,
      amountMinor: booking.amountMinor ?? 0,
      feeWaived: booking.feeWaived,
    }).waivable;

  return (
    <>
      <PageHero
        eyebrow={viewerRole === "student" ? "Your lessons" : "Teaching"}
        title={title}
        copy={`${dayLabel}, ${rangeLabel}.`}
        breadcrumb="Bookings"
      />

      <section className="py-16 lg:py-20">
        <div className="container-site">
          <p className="mb-8 text-[0.85rem]">
            <Link href="/account/bookings" className="text-ink-500 transition-colors hover:text-ink-900">
              Back to your bookings
            </Link>
          </p>

          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
            <div className="grid gap-6">
              <Panel title="This lesson" action={<BookingStatusPill status={booking.status} />}>
                <Rows>
                  <Row label="When" value={`${dayLabel}, ${rangeLabel}`} />
                  <Row label="Time zone" value={timezoneLabel(booking.timezone)} />
                  <Row label="Length" value={`${durationMinutes} minutes`} />
                  <Row
                    label={viewerRole === "student" ? "Teacher" : "Student"}
                    value={
                      viewerRole === "student"
                        ? teacher?.slug
                          ? (
                              <Link
                                href={`/teachers/${teacher.slug}`}
                                className="transition-colors hover:text-brand-700"
                              >
                                {teacher.displayName}
                              </Link>
                            )
                          : (teacher?.displayName ?? "Your teacher")
                        : (student?.name ?? "Student")
                    }
                  />
                  {gig?.subject ? <Row label="Subject" value={gig.subject} /> : null}
                  <Row label="Reference" value={booking.reference} />
                </Rows>

                {/* The one entrance to the lesson. `detail.session` is already
                    in the six-way read above, so this costs no extra query, and
                    the room itself is acquired by the lesson page rather than
                    here: a booking page that had to reach Whereby before it
                    could render would fail for a reason that has nothing to do
                    with the booking. */}
                {lessonHref ? (
                  <div className="pt-5">
                    <ButtonLink href={lessonHref} size="sm">
                      Open the lesson room
                    </ButtonLink>
                    <p className="pt-4 text-[0.85rem] leading-relaxed text-ink-500">
                      The lesson runs on that page, in your browser. Nothing to install, and no
                      other link to keep track of. The room opens shortly before the start, and the
                      lesson is recorded.
                    </p>
                  </div>
                ) : (
                  <p className="pt-4 text-[0.85rem] leading-relaxed text-ink-500">
                    {cancelled
                      ? "This lesson is cancelled, so there is no room to open."
                      : "The lesson room is not attached to this booking. Reply to your confirmation email and we will sort it out."}
                  </p>
                )}
              </Panel>

              <Panel title="Payment">
                <Rows>
                  <Row
                    label="Amount"
                    value={
                      booking.amountMinor !== null && booking.currency
                        ? formatMinor(booking.amountMinor, booking.currency)
                        : "Not recorded"
                    }
                  />
                  <Row label="Paid with" value={providerLabel(provider)} />
                  <Row label="Payment status" value={paymentLabel(payment?.status)} />
                  {payment?.refundedMinor && payment.refundedMinor > 0 && booking.currency ? (
                    <Row
                      label="Refunded"
                      value={`${formatMinor(payment.refundedMinor, booking.currency)}${
                        payment.refundedAt ? `, ${bookingDateLabel(payment.refundedAt, booking.timezone)}` : ""
                      }`}
                    />
                  ) : null}
                </Rows>

                {cancelled ? (
                  <div className="pt-4">
                    <Notice tone="info" icon={Info} title="Where the money stands">
                      {refundStanding(provider, payment?.refundedMinor ?? 0)}
                    </Notice>
                  </div>
                ) : null}
              </Panel>

              {cancelled ? (
                <Panel title="Cancelled">
                  <Rows>
                    {booking.cancelledAt ? (
                      <Row
                        label="Cancelled on"
                        value={bookingDateLabel(booking.cancelledAt, booking.timezone)}
                      />
                    ) : null}
                    {booking.cancellationReason ? (
                      <Row label="Reason given" value={booking.cancellationReason} />
                    ) : null}
                  </Rows>
                  <p className="pt-4 text-[0.85rem] leading-relaxed text-ink-500">
                    {viewerRole === "student"
                      ? "This time has gone back on your teacher's calendar. Book another whenever you are ready."
                      : "This time is back on your calendar and open for other students."}
                  </p>
                </Panel>
              ) : null}

              {/* Both change panels sit in the wide column: the reschedule one
                  carries a seven column month grid, which is unreadable in a
                  340px rail. */}
              {viewerRole === "student" && gig && !cancelled ? (
                <ReschedulePanel
                  reference={booking.reference}
                  gigId={gig.id}
                  timezone={booking.timezone}
                  timezoneNote={timezoneNote(booking.timezone)}
                  allowed={rescheduleOutcome.allowed}
                  policyMessage={rescheduleOutcome.message}
                  currentLabel={`${dayLabel}, ${rangeLabel}`}
                />
              ) : null}

              {!cancelled ? (
                <CancelPanel
                  reference={booking.reference}
                  allowed={cancelOutcome.allowed}
                  policyMessage={cancelOutcome.message}
                  moneyLine={moneyLine}
                  actor={viewerRole}
                  waivable={cancelOutcome.waivable && viewerRole === "student"}
                />
              ) : null}
            </div>

            <aside className="grid content-start gap-6">
              {/* The only way a student can open a conversation, and it is
                  attached to the booking that entitles them to one. The action
                  re-derives that entitlement on the server rather than trusting
                  the id below, so this is a shortcut and never a permission. */}
              {viewerRole === "student" && teacher && !cancelled ? (
                <Panel title="Talk to your teacher">
                  <p className="text-[0.9rem] leading-relaxed text-ink-700">
                    Ask about what to bring, what you would like to cover, or anything you are stuck
                    on before the lesson.
                  </p>
                  <div className="mt-5">
                    <MessageTeacherButton teacherProfileId={teacher.profileId} />
                  </div>
                  <p className="mt-4 text-[0.8rem] leading-relaxed text-ink-400">
                    Messages stay on Lemon Learning. Phone numbers, email addresses and links to
                    other apps are not delivered.
                  </p>
                </Panel>
              ) : null}

              {!cancelled ? (
                <Notice tone="info" icon={CalendarDays} title="Changing this lesson">
                  {`Cancel or move it for free up to ${FREE_WINDOW_HOURS} hours before it starts. Inside that, the payment is forfeited unless your teacher waives it.`}
                </Notice>
              ) : null}

              {booking.feeWaived && !cancelled ? (
                <Notice tone="ok" title="Late change fee waived">
                  {viewerRole === "student"
                    ? "Your teacher has waived the late change fee on this lesson, so cancelling refunds you in full."
                    : "You have waived the late change fee on this lesson. If the student cancels now, they are refunded in full."}
                </Notice>
              ) : null}

              {canOfferWaiver ? (
                <Panel title="Waive the late change fee">
                  <p className="text-[0.9rem] leading-relaxed text-ink-700">
                    This lesson starts inside the {FREE_WINDOW_HOURS} hour window, so cancelling it
                    now would cost the student the payment. Waiving lets them cancel and be refunded
                    in full.
                  </p>
                  <form action={waiveCancellationFeeAction} className="mt-5">
                    <input type="hidden" name="reference" value={booking.reference} />
                    <Button type="submit" variant="outline" size="sm">
                      Waive the fee
                    </Button>
                  </form>
                </Panel>
              ) : null}

              {viewerRole !== "student" && !cancelled ? (
                <Notice tone="info" icon={CircleAlert}>
                  You are looking at this booking as its {viewerRole}. Anything you cancel here
                  refunds the student in full.
                </Notice>
              ) : null}
            </aside>
          </div>
        </div>
      </section>
    </>
  );
}

/* ── Small pieces, local to this page ───────────────────────────────────── */

/** What actually took the money, falling back to the hold's frozen choice. */
function providerOf(detail: BookingDetail): CheckoutProvider {
  return detail.payment?.provider ?? detail.hold?.provider ?? "manual";
}

function providerLabel(provider: CheckoutProvider): string {
  switch (provider) {
    case "stripe":
      return "Card payment";
    case "payhere":
      return "PayHere";
    case "paypal":
      return "PayPal";
    case "simulated":
      return "Simulated payment, no money moved";
    default:
      return "No charge";
  }
}

function paymentLabel(status: string | null | undefined): string {
  switch (status) {
    case "paid":
      return "Paid";
    case "pending":
      return "Waiting on the provider";
    case "failed":
      return "Failed";
    case "refunded":
      return "Refunded";
    case "partially_refunded":
      return "Partly refunded";
    case "cancelled":
      return "Cancelled";
    default:
      return "Not recorded";
  }
}

/**
 * What we can honestly say about a refund on a cancelled booking.
 *
 * Deliberately never claims money has been sent. `payments.refunded_minor` is
 * the only record of money that actually came back, and it is written by the
 * provider's own webhook, so an unset value means nothing has been confirmed.
 * That is especially true in Sri Lanka: PayHere has no refund API at all, and a
 * page telling a student their refund is on its way would be a promise no code
 * here can keep.
 */
function refundStanding(provider: CheckoutProvider, refundedMinor: number): string {
  if (refundedMinor > 0) {
    return "The refund on this booking has been recorded against the original payment.";
  }
  if (provider === "payhere") {
    return "No refund has been recorded on this booking yet. PayHere refunds are arranged by hand, so if money is owed back, someone from our team sorts it out with you directly.";
  }
  if (provider === "stripe") {
    return "No refund has been recorded on this booking yet. Anything owed back goes to the card you paid with, and card refunds usually take 5 to 10 working days to show up.";
  }
  if (provider === "paypal") {
    return "No refund has been recorded on this booking yet. Anything owed back goes to your PayPal account, and PayPal refunds usually show up within a few days.";
  }
  return "No money was taken for this booking, so there is nothing to send back.";
}
