import { and, eq, isNull, or } from "drizzle-orm";
import { NextResponse } from "next/server";

import type { CheckoutState, CheckoutStatusResponse } from "@/lib/booking/api-types";
import { toCheckoutProvider } from "@/lib/booking/checkout";
import { holdByReference } from "@/lib/booking/holds";
import { isBookingReference } from "@/lib/booking/reference";
import { getDb } from "@/lib/db";
import { bookings, payments } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * GET /api/checkout/[reference]/status
 *
 * How the browser finds out that a payment worked, given that the browser is
 * never allowed to write. Every row is created by the webhook, the notify
 * handler or the simulated confirm, all of them server side, so the waiting
 * screen has nothing to report until it asks. There is no push channel until
 * chat brings Server-Sent Events, and a redirect back from a provider can
 * easily beat the webhook that follows it.
 *
 * It answers 404 rather than 403 to anyone who is not the hold's student or an
 * admin, so the endpoint cannot be used to find out which references exist.
 * That is the same rule the verification-document route follows.
 *
 * Polling this is safe to abandon. Closing the tab loses nothing: the booking
 * is written by the webhook either way and the receipt is already queued.
 */

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Says nothing about whether the reference exists. */
function notFound() {
  return new NextResponse(null, { status: 404, headers: NO_STORE });
}

function messageFor(state: CheckoutState): string {
  switch (state) {
    case "confirmed":
      return "Your lesson is booked. The full details and your receipt are on your bookings page.";
    case "pending":
      return "We are waiting for your payment to be confirmed. This page updates on its own, and you can leave it safely: your receipt is emailed either way.";
    case "expired":
      return "This checkout ran out of time, so the slot has been let go. If your payment did go through we will still confirm the lesson and email you.";
    case "taken":
      /* Covers two different reasons the reference could not be turned into a
         booking: a one-to-one instant somebody else booked first, or a group
         class that filled up between the last free seat and this payment
         landing. Both leave the same shape (money moved, no booking), and
         from here there is no way to tell them apart that is worth a
         schema change, so the copy is written to be true of either. */
      return "Someone else took that time or the last seat before your payment came through. Nothing is lost: we will refund you, and you can pick another time.";
    case "failed":
      return "This checkout was not completed and nothing has been charged. Please pick a time again whenever you are ready.";
  }
}

/**
 * A payment that moved money for this reference and will never become a
 * booking.
 *
 * `fulfilPayment` writes the `payments` row as its very first statement and
 * only ever points it at a booking on the SUCCESS path (`payments.bookingId`
 * is set in the same transaction as the booking insert, never on a
 * rejection). A rejection - amount mismatch, a vanished gig, a full group
 * occurrence, a slot taken over - resets the HOLD's status so the calendar
 * slot goes back on offer, but that reset is not a signal this endpoint can
 * read on its own: a "pending" or not-yet-expired hold looks identical to an
 * ordinary in-flight checkout, and an expired one reads as "expired", which
 * promises a confirmation that this reference will never receive (a rejected
 * reference is never revisited: a replayed webhook for the same provider
 * payment id short-circuits to `already_fulfilled` with no booking, by
 * design). Checked ahead of the hold's own status for exactly that reason.
 */
async function orphanedPayment(reference: string): Promise<boolean> {
  const db = getDb();
  if (!db) return false;

  const [row] = await db
    .select({ id: payments.id })
    .from(payments)
    .where(
      and(
        eq(payments.orderId, reference),
        isNull(payments.bookingId),
        or(
          eq(payments.status, "paid"),
          eq(payments.status, "refunded"),
          eq(payments.status, "partially_refunded"),
        ),
      ),
    )
    .limit(1);

  return Boolean(row);
}

export async function GET(
  _request: Request,
  ctx: RouteContext<"/api/checkout/[reference]/status">,
) {
  const { reference } = await ctx.params;

  /* A shape check before the database, so junk in the URL is a miss rather
     than a query. */
  if (!isBookingReference(reference)) return notFound();

  const user = await getCurrentUser();
  if (!user) return notFound();

  const hold = await holdByReference(reference);

  if (hold) {
    if (hold.studentId !== user.id && !user.isAdmin) return notFound();

    /*
     * The hold's own booking_id is the answer, whatever its status says.
     *
     * A cancelled booking releases its hold so the slot can be booked again,
     * which leaves status 'released' on a reference that really did produce a
     * booking. This endpoint reports on the CHECKOUT, so the honest answer is
     * still "confirmed, here it is"; the booking page it links to is where the
     * cancellation is shown.
     */
    let state: CheckoutState;
    if (hold.bookingId) {
      state = "confirmed";
    } else if (await orphanedPayment(reference)) {
      /* Ahead of every hold-status branch below: see `orphanedPayment`'s own
         comment for why a rejected reference must never be read as merely
         "pending" or "expired". */
      state = "taken";
    } else if (hold.status === "consumed") {
      /* Claimed but not yet back-referenced. Fulfilment does both inside one
         transaction, so this is only ever seen mid-flight. */
      state = "pending";
    } else if (hold.status === "released") {
      state = "failed";
    } else if (hold.expiresAt.getTime() <= Date.now()) {
      /* Not final. An expired hold that nobody took over still fulfils if the
         provider reports success, which is why the message says so. */
      state = "expired";
    } else {
      state = "pending";
    }

    const body: CheckoutStatusResponse = {
      reference,
      state,
      provider: toCheckoutProvider(hold.provider),
      bookingId: hold.bookingId,
      bookingHref: hold.bookingId ? `/account/bookings/${reference}` : null,
      startsAt: hold.startsAt.toISOString(),
      endsAt: hold.endsAt.toISOString(),
      timezone: hold.timezone,
      expiresAt: hold.expiresAt.toISOString(),
      message: messageFor(state),
    };

    return NextResponse.json(body, { headers: NO_STORE });
  }

  const db = getDb();
  if (!db) return notFound();

  /*
   * No hold row. Two things can have happened.
   *
   * One: the hold was removed but the booking survived, which is what a gig
   * being deleted does (booking_holds cascades from gigs, bookings does not).
   * The booking carries its own time, so the answer is complete.
   */
  const [booking] = await db
    .select({
      id: bookings.id,
      studentId: bookings.studentId,
      startsAt: bookings.startsAt,
      endsAt: bookings.endsAt,
      timezone: bookings.timezone,
    })
    .from(bookings)
    .where(eq(bookings.reference, reference))
    .limit(1);

  if (booking) {
    if (booking.studentId !== user.id && !user.isAdmin) return notFound();

    const body: CheckoutStatusResponse = {
      reference,
      state: "confirmed",
      /* The hold carried the provider and it is gone. `manual` is the closest
         true statement: nothing about this booking is awaiting a provider. */
      provider: "manual",
      bookingId: booking.id,
      bookingHref: `/account/bookings/${reference}`,
      startsAt: booking.startsAt.toISOString(),
      endsAt: booking.endsAt.toISOString(),
      timezone: booking.timezone,
      /* Nothing is waiting on a clock any more, and the reservation that
         carried the expiry is gone. */
      expiresAt: "",
      message: messageFor("confirmed"),
    };

    return NextResponse.json(body, { headers: NO_STORE });
  }

  /*
   * Two: this student's hold expired, another student took the slot over, and
   * then the first student's payment landed. Fulfilment records the payment
   * with no booking and queues it for a refund, and this is the only place the
   * person who paid can be told so.
   *
   * The slot record is gone with the takeover, so there is no lesson time left
   * to report and the instants come back empty. Inventing times for a lesson
   * that will not happen would be worse than leaving them blank; `message` is
   * what the reader is meant to act on here.
   */
  const [payment] = await db
    .select({
      userId: payments.userId,
      bookingId: payments.bookingId,
      provider: payments.provider,
      status: payments.status,
    })
    .from(payments)
    .where(eq(payments.orderId, reference))
    .limit(1);

  if (!payment || (payment.userId !== user.id && !user.isAdmin)) return notFound();
  if (payment.bookingId) return notFound();

  /* Anything other than a charge that never landed means money moved, and the
     reader must not be told nothing was taken. A refunded row reaches here too:
     the refund closed the money side, but the lesson still never happened, so
     "someone took that time" is the honest report either way. */
  const charged =
    payment.status === "paid" ||
    payment.status === "refunded" ||
    payment.status === "partially_refunded";
  const state: CheckoutState = charged ? "taken" : "failed";

  const body: CheckoutStatusResponse = {
    reference,
    state,
    provider: toCheckoutProvider(payment.provider),
    bookingId: null,
    bookingHref: null,
    startsAt: "",
    endsAt: "",
    timezone: "",
    expiresAt: "",
    message: messageFor(state),
  };

  return NextResponse.json(body, { headers: NO_STORE });
}
