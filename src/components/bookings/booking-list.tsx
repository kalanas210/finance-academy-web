import Link from "next/link";
import { CalendarDays, Clock3 } from "lucide-react";

import { BookingStatusPill } from "@/components/bookings/booking-status-pill";
import { Empty } from "@/components/ui/panel";
import type { CheckoutProvider } from "@/lib/booking/api-types";
import { isValidTimezone, timezoneLabel, zonedTimeLabel } from "@/lib/booking/timezones";
import type { BookingListItem } from "@/lib/booking-queries";
import { formatMinor } from "@/lib/money";
import type { Currency } from "@/lib/regions";

/**
 * A list of lessons, for the student's own page and the teacher's schedule.
 *
 * Every time on this page is rendered in the zone stored on the booking row,
 * not in the reader's browser zone and not on the server's clock. That zone is
 * what the student's device reported when they picked the slot, and it is the
 * zone their receipt and their calendar invitation already carry, so a lesson
 * that says 5:30pm in one place says 5:30pm in all of them. A teacher reading
 * their schedule sees the same instant in the same student's zone, which is
 * deliberate: the line underneath names the zone, so there is never a quiet
 * disagreement about which 5:30 anyone means.
 */

/** "Tuesday 3 September", in the booking's own zone. */
export function bookingDayLabel(instant: Date, timezone: string): string {
  const zone = isValidTimezone(timezone) ? timezone : "UTC";
  return new Intl.DateTimeFormat("en-NZ", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: zone,
  }).format(instant);
}

/** "Tuesday 3 September 2026", where the year is worth spelling out. */
export function bookingDateLabel(instant: Date, timezone: string): string {
  const zone = isValidTimezone(timezone) ? timezone : "UTC";
  return new Intl.DateTimeFormat("en-NZ", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: zone,
  }).format(instant);
}

/** "5:30 PM", in the booking's own zone. */
export function bookingTimeLabel(instant: Date, timezone: string): string {
  const zone = isValidTimezone(timezone) ? timezone : "UTC";
  return zonedTimeLabel(instant, zone);
}

/** "5:30 PM to 6:30 PM". */
export function bookingRangeLabel(startsAt: Date, endsAt: Date, timezone: string): string {
  return `${bookingTimeLabel(startsAt, timezone)} to ${bookingTimeLabel(endsAt, timezone)}`;
}

/** "Times shown in Auckland, New Zealand." */
export function timezoneNote(timezone: string): string {
  return `Times shown in ${timezoneLabel(timezone)}.`;
}

/**
 * What happens to the money when a booking is cancelled, said once.
 *
 * The confirm panel shows this BEFORE the student commits, and the cancel
 * action puts the same sentence in the cancellation email and in what the page
 * says afterwards. One definition, because a student told one thing on the
 * button and another in their inbox has every reason to distrust both.
 *
 * The distinction that carries the weight is PayHere. It has no refund API, so
 * for a Sri Lankan student the honest sentence is that the money is owed and a
 * person will send it. Saying a refund is on its way would be a promise no code
 * in this repository can keep, and the first they would hear otherwise is a
 * bank statement that never changes.
 */
export function refundOutlook(
  provider: CheckoutProvider,
  refundMinor: number,
  forfeitMinor: number,
  currency: Currency | null,
): string {
  const money = (minor: number) => (currency ? formatMinor(minor, currency) : "the payment");

  if (refundMinor <= 0) {
    if (forfeitMinor <= 0) {
      return "There was no payment on this booking, so there is nothing to refund.";
    }
    return `${money(forfeitMinor)} is not refunded and stays with your teacher.`;
  }

  switch (provider) {
    case "stripe":
      return `${money(refundMinor)} goes back to the card you paid with. Card refunds usually take 5 to 10 working days to show up.`;
    case "paypal":
      return `${money(refundMinor)} goes back to your PayPal account. PayPal refunds usually show up within a few days.`;
    case "payhere":
      return `You are owed ${money(refundMinor)} back. PayHere does not let us send that automatically, so a person from our team arranges it and emails you once it is on its way.`;
    default:
      return `No money was taken for this booking, so there is nothing to send back. ${money(refundMinor)} is recorded as refunded in our books.`;
  }
}

type Props = {
  items: BookingListItem[];
  /** Whose page this is. Decides which name is worth showing on each row. */
  viewer: "student" | "teacher";
  /** When set, each row's title links to `${hrefBase}/${reference}`. */
  hrefBase?: string;
  /** Shown in place of the list when there is nothing in it. */
  empty: string;
  /** A row slot for anything the page wants under a booking, such as a waiver. */
  renderExtra?: (item: BookingListItem) => React.ReactNode;
};

export function BookingList({ items, viewer, hrefBase, empty, renderExtra }: Props) {
  if (items.length === 0) return <Empty>{empty}</Empty>;

  return (
    <ul className="divide-y divide-line">
      {items.map((item) => {
        const counterpart = viewer === "student" ? item.teacherName : item.studentName;
        const title = hrefBase ? (
          <Link
            href={`${hrefBase}/${item.reference}`}
            className="text-[1rem] font-semibold text-ink-900 transition-colors hover:text-brand-700"
          >
            {item.gigTitle}
          </Link>
        ) : (
          <span className="text-[1rem] font-semibold text-ink-900">{item.gigTitle}</span>
        );

        return (
          <li key={item.reference} className="flex flex-wrap gap-x-6 gap-y-3 py-5 first:pt-0">
            <div className="min-w-0 grow">
              {title}
              <p className="mt-1 text-[0.85rem] text-ink-500">
                {viewer === "student" ? "With " : "For "}
                {counterpart}
                {item.subject ? `, ${item.subject}` : ""}
              </p>

              <p className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1 text-[0.85rem] text-ink-700">
                <span className="flex items-center gap-2">
                  <CalendarDays className="size-4 text-brand-600" />
                  {bookingDayLabel(item.startsAt, item.timezone)}
                </span>
                <span className="flex items-center gap-2">
                  <Clock3 className="size-4 text-brand-600" />
                  {bookingRangeLabel(item.startsAt, item.endsAt, item.timezone)}
                </span>
              </p>

              <p className="mt-1 text-[0.78rem] text-ink-400">
                {timezoneNote(item.timezone)} Reference {item.reference}.
              </p>

              {renderExtra ? renderExtra(item) : null}
            </div>

            <div className="flex shrink-0 flex-col items-start gap-2 sm:items-end">
              <BookingStatusPill status={item.status} />
              {item.amountMinor !== null && item.currency ? (
                <span className="text-[0.85rem] font-semibold text-ink-700">
                  {formatMinor(item.amountMinor, item.currency)}
                </span>
              ) : null}
              {item.feeWaived && item.status === "confirmed" ? (
                <span className="text-[0.78rem] text-ink-400">Late change fee waived</span>
              ) : null}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
