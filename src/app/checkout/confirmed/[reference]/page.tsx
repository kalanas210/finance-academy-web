import type { Metadata } from "next";
import { CircleCheck, Mail } from "lucide-react";
import { ConfirmedPanel } from "@/components/checkout/confirmed-panel";
import {
  OrderSummary,
  formatDayLabel,
  formatTimeRange,
  formatZoneCaption,
} from "@/components/checkout/order-summary";
import { PageHero } from "@/components/layout/page-hero";
import { ButtonLink } from "@/components/ui/button";
import { Notice, Panel, Row, Rows } from "@/components/ui/panel";
import { isBookingReference } from "@/lib/booking/reference";
import { bookingByReference } from "@/lib/booking-queries";
import { lessonPath } from "@/lib/lessons/room";
import { formatMinor } from "@/lib/money";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = {
  title: "Your booking",
  robots: { index: false, follow: false },
};

/**
 * Where every checkout ends, whichever way it was paid for.
 *
 * Stripe redirects here, PayHere redirects here, the in-place card
 * confirmation pushes here and the simulated confirm pushes here. That is
 * deliberate: one landing means one place that has to be right about what a
 * booked lesson looks like.
 *
 * The page asks the database first. If the booking already exists, the webhook
 * has been and gone and the receipt renders immediately with nothing polling.
 * If it does not, the browser has simply arrived ahead of the webhook, and the
 * client panel below asks the status endpoint until it does. Neither path
 * writes anything: the browser has no way to create a booking and is not given
 * one.
 *
 * Nothing here tells the reader to go and check their email. With no Resend
 * key configured `sendEmail` reports success while sending nothing, so the
 * page itself has to carry the whole answer.
 */
export default async function CheckoutConfirmedPage(props: {
  params: Promise<{ reference: string }>;
}) {
  /* `params` is a Promise in this version of Next: the synchronous shim from
     15 is gone entirely, so it is awaited rather than destructured. */
  const { reference } = await props.params;
  const user = await requireUser(`/checkout/confirmed/${reference}`);

  /* A shape check before the database, so junk in the URL never becomes a
     query. `bookingByReference` answers null for a reference that is not this
     reader's, so a guessed one reads the same as a missing one. */
  const detail = isBookingReference(reference)
    ? await bookingByReference(reference, {
        userId: user.id,
        isAdmin: Boolean(user.isAdmin),
        /* The confirmed page is the student's. A teacher looking at their own
           schedule has their own page for it. */
        teacherProfileId: null,
      })
    : null;

  const booked = detail?.booking ?? null;

  /* "" when there is no lesson session behind the booking, which the templates
     and this page both read as "leave the link out" rather than emitting a
     "/lessons/" that goes nowhere. */
  const lessonHref = lessonPath(detail?.session?.id);

  return (
    <>
      <PageHero
        eyebrow="Booking"
        title={booked ? "Your lesson is booked" : "Finishing your booking"}
        copy={
          booked
            ? "Everything you need is below, and the same details are in your bookings area whenever you want them."
            : "Your payment is on its way to us. This page updates on its own."
        }
        breadcrumb="Booking"
      />

      <section className="py-16 lg:py-20">
        <div className="container-site">
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="grid content-start gap-6">
              {booked && detail ? (
                <>
                  <Notice tone="ok" icon={CircleCheck} title="Payment received">
                    <p>
                      {detail.teacher?.displayName ?? "Your teacher"} has been told, and the lesson
                      is on both of your calendars. You can cancel or reschedule for free up to 24
                      hours before it starts.
                    </p>
                  </Notice>

                  <Panel title="Your booking">
                    <Rows>
                      <Row
                        label="Reference"
                        value={<span className="font-mono">{booked.reference}</span>}
                      />
                      <Row
                        label="Lesson"
                        value={detail.gig?.title ?? "Lesson with your teacher"}
                      />
                      <Row
                        label="Teacher"
                        value={detail.teacher?.displayName ?? "Your teacher"}
                      />
                      <Row
                        label="Starts"
                        value={formatDayLabel(booked.startsAt.toISOString(), booked.timezone)}
                      />
                      <Row
                        label="Time"
                        value={
                          <span className="block text-right">
                            {formatTimeRange(
                              booked.startsAt.toISOString(),
                              booked.endsAt.toISOString(),
                              booked.timezone,
                            )}
                            <span className="mt-0.5 block text-[0.8rem] text-ink-400">
                              {formatZoneCaption(booked.timezone)}
                            </span>
                          </span>
                        }
                      />
                      <Row
                        label="Paid"
                        value={
                          booked.amountMinor !== null && booked.currency
                            ? formatMinor(booked.amountMinor, booked.currency)
                            : "Not recorded"
                        }
                      />
                    </Rows>

                    <div className="mt-6 flex flex-wrap gap-3">
                      {/* First, and the primary button, because it answers the
                          question the reader actually has: where do I go when
                          the lesson starts? `detail.session` is already loaded,
                          so this adds no query, and the room itself is acquired
                          by the lesson page rather than here. */}
                      {lessonHref ? (
                        <ButtonLink href={lessonHref}>Open the lesson room</ButtonLink>
                      ) : null}
                      <ButtonLink
                        href={`/account/bookings/${booked.reference}`}
                        variant={lessonHref ? "outline" : "primary"}
                      >
                        Manage this booking
                      </ButtonLink>
                      <ButtonLink href="/account/bookings" variant="outline">
                        All your bookings
                      </ButtonLink>
                    </div>

                    {lessonHref ? (
                      <p className="mt-5 text-[0.85rem] leading-relaxed text-ink-500">
                        The lesson runs on that page, in your browser. Nothing to install and no
                        other link to keep. The room opens shortly before the start, and the lesson
                        is recorded.
                      </p>
                    ) : null}
                  </Panel>

                  <Notice tone="info" icon={Mail} title="Your receipt">
                    <p>
                      A receipt and a calendar invitation are emailed to {user.email}. If it does
                      not arrive, everything on this page is also on your bookings page, so nothing
                      depends on that email reaching you.
                    </p>
                  </Notice>
                </>
              ) : (
                <ConfirmedPanel reference={reference} />
              )}
            </div>

            <aside className="grid content-start gap-6">
              {booked && detail ? (
                <OrderSummary
                  title="Lesson details"
                  teacherName={detail.teacher?.displayName ?? "Your teacher"}
                  gigTitle={detail.gig?.title ?? "Lesson"}
                  subject={detail.gig?.subject ?? ""}
                  durationMinutes={Math.max(
                    1,
                    Math.round(
                      (booked.endsAt.getTime() - booked.startsAt.getTime()) / 60_000,
                    ),
                  )}
                  priceLabel={
                    booked.amountMinor !== null && booked.currency
                      ? formatMinor(booked.amountMinor, booked.currency)
                      : "Not recorded"
                  }
                  timezone={booked.timezone}
                  startISO={booked.startsAt.toISOString()}
                  endISO={booked.endsAt.toISOString()}
                  footer={
                    <p className="text-[0.85rem] leading-relaxed text-ink-500">
                      Keep the reference{" "}
                      <span className="font-mono text-ink-900">{booked.reference}</span> handy if
                      you ever need to ask us about this lesson.
                    </p>
                  }
                />
              ) : (
                <Panel title="Your reference">
                  <p className="font-mono text-[1rem] text-ink-900">{reference}</p>
                  <p className="mt-3 text-[0.85rem] leading-relaxed text-ink-500">
                    Quote this if you need to ask us anything about this payment. It is safe to
                    close this page: the booking is recorded on our side either way.
                  </p>
                </Panel>
              )}
            </aside>
          </div>
        </div>
      </section>
    </>
  );
}
