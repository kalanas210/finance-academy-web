import { CalendarDays } from "lucide-react";

import { BookingList } from "@/components/bookings/booking-list";
import { Button } from "@/components/ui/button";
import { Notice, Panel, Row, Rows } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import { waiveCancellationFeeAction } from "@/lib/booking-actions";
import type { BookingListItem } from "@/lib/booking-queries";
import { evaluateBookingChange, FREE_WINDOW_HOURS } from "@/lib/booking/policy";

/**
 * A teacher's schedule: who has booked them, and the one decision they can make
 * about a lesson somebody wants to get out of at short notice.
 *
 * Whether the waiver is worth offering on a row is not worked out here. The row
 * asks `evaluateBookingChange` what would happen if this booking's STUDENT
 * tried to cancel right now, and the button appears only when the policy says
 * that would cost them the payment and that a waiver could still let it
 * through. That keeps the 24 hour rule in one place: change the window and this
 * list follows without anybody remembering it exists.
 *
 * Waiving does not cancel anything. It tells the policy that a late
 * cancellation on this booking refunds in full, and the student still chooses.
 * A teacher offering to let someone off is not the same as deciding for them.
 */

type Props = {
  upcoming: BookingListItem[];
  past: BookingListItem[];
  counts: { upcoming: number; past: number; cancelled: number };
};

export function TeacherBookings({ upcoming, past, counts }: Props) {
  const now = new Date();

  return (
    <div className="grid gap-6">
      <Reveal>
        <Panel title="Your schedule">
          <Rows>
            <Row label="Coming up" value={String(counts.upcoming)} />
            <Row label="Taught" value={String(counts.past)} />
            <Row label="Cancelled" value={String(counts.cancelled)} />
          </Rows>
          <p className="pt-4 text-[0.85rem] leading-relaxed text-ink-500">
            {`Students can cancel or move a lesson for free up to ${FREE_WINDOW_HOURS} hours before it starts. Inside that window the payment stays with you, unless you waive it.`}
          </p>
        </Panel>
      </Reveal>

      <Reveal delay={0.06}>
        <Panel title="Coming up">
          {upcoming.length === 0 ? null : (
            <div className="mb-5">
              <Notice tone="info" icon={CalendarDays}>
                Times are shown in each student&rsquo;s own time zone, which is the one printed on
                their booking and their calendar invitation.
              </Notice>
            </div>
          )}

          <BookingList
            items={upcoming}
            viewer="teacher"
            empty="Nobody has booked a time with you yet. Check your availability and make sure a lesson is live."
            renderExtra={(item) => <WaiveRow item={item} now={now} />}
          />
        </Panel>
      </Reveal>

      <Reveal delay={0.12}>
        <Panel title="Earlier lessons">
          <BookingList
            items={past}
            viewer="teacher"
            empty="Lessons you have already taught will show up here."
          />
        </Panel>
      </Reveal>
    </div>
  );
}

/* ── Small pieces, local to this component ──────────────────────────────── */

function WaiveRow({ item, now }: { item: BookingListItem; now: Date }) {
  if (item.feeWaived) return null;

  /* The question this button answers, asked of the module that owns it: what
     would happen if this booking's student tried to cancel right now? */
  const outcome = evaluateBookingChange({
    now,
    startsAt: item.startsAt,
    actor: "student",
    intent: "cancel",
    status: item.status,
    amountMinor: item.amountMinor ?? 0,
    feeWaived: item.feeWaived,
  });

  if (!outcome.waivable) return null;

  return (
    <div className="mt-4 rounded-xl border border-accent-200 bg-accent-50 p-4">
      <p className="text-[0.85rem] leading-relaxed text-ink-700">
        This lesson is inside the {FREE_WINDOW_HOURS} hour window, so cancelling now would cost the
        student what they paid. Waiving lets them cancel and be refunded in full.
      </p>
      <form action={waiveCancellationFeeAction} className="mt-3">
        <input type="hidden" name="reference" value={item.reference} />
        <Button type="submit" variant="outline" size="sm">
          Waive the late change fee
        </Button>
      </form>
    </div>
  );
}
