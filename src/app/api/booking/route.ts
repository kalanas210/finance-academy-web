import { NextResponse } from "next/server";
import { addMinutes, format } from "date-fns";
import { toZonedTime } from "date-fns-tz";
import type { BookingRequest, BookingResult } from "@/lib/booking-types";
import { buildIcs, googleCalendarUrl } from "@/lib/calendar-links";
import { dbConfigured, getDb } from "@/lib/db";
import { bookings, payments } from "@/lib/db/schema";
import { createCalendarEvent, googleConfigured } from "@/lib/google-calendar";
import { site } from "@/lib/site";

export const dynamic = "force-dynamic";

function reference() {
  const stamp = Date.now().toString(36).toUpperCase().slice(-5);
  const rand = Math.floor(Math.random() * 46_656)
    .toString(36)
    .toUpperCase()
    .padStart(3, "0");
  return `LL-${stamp}${rand}`;
}

function isEmail(value: unknown): value is string {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
}

/**
 * Trims a client-supplied string to a sane length, or null when it is empty.
 *
 * This route takes an unauthenticated POST and writes it to the database, so
 * every text column needs a ceiling. Truncating rather than rejecting is
 * deliberate: the caller has already paid by this point, and losing the tail
 * of an over-long note is better than losing the booking.
 */
function cap(value: unknown, max: number) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : null;
}

/**
 * Persists the legacy wizard's booking.
 *
 * This is a stopgap. The wizard still creates the booking from the browser's
 * success callback, which is the lost-booking bug S4 fixes by moving creation
 * behind the payment webhook. Until then, at least the row exists, so a
 * booking that the browser then drops is recoverable from the database rather
 * than only from a log line.
 *
 * It never fails the request: the student has already paid by the time we get
 * here, and a database hiccup must not turn a completed payment into an error
 * page. Failures log the whole booking, exactly like the calendar path.
 */
async function persistBooking({
  reference,
  body,
  start,
  end,
}: {
  reference: string;
  body: BookingRequest;
  start: Date;
  end: Date;
}) {
  if (!dbConfigured()) return;
  const db = getDb();
  if (!db) return;

  const priceLKR = Number.isFinite(Number(body.priceLKR)) ? Math.max(0, Number(body.priceLKR)) : 0;
  const amountMinor = Math.round(priceLKR * 100);
  const paymentStatus = body.payment?.status ?? "DEMO";

  /* What the payment row says must describe what actually happened, not what
     the server happens to be configured for. The wizard falls back to its
     simulated path whenever payhere.js fails to load, which can happen in
     production with real credentials installed (an ad blocker is enough). If
     the provider were read from payhereConfigured(), that unpaid checkout
     would be indistinguishable from a settled PayHere charge, and S7 would
     later pay a teacher out of it. */
  const provider =
    paymentStatus === "FREE" ? "manual" : paymentStatus === "DEMO" ? "simulated" : "payhere";
  const settled = paymentStatus === "PAID" || paymentStatus === "FREE";

  /* The wizard sends the literal string "FREE" as the payment id for the free
     discovery session, which is a constant sitting under a unique index on
     (provider, provider_payment_id). Left alone, the second free booking ever
     made would collide, roll back the whole transaction, and lose the booking
     row with it. Postgres treats NULLs as distinct, so null is the honest
     value for "the provider gave us no id". */
  const providerPaymentId =
    body.payment?.paymentId && body.payment.paymentId !== "FREE" ? body.payment.paymentId : null;

  try {
    await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(bookings)
        .values({
          reference,
          status: "confirmed",
          startsAt: start,
          endsAt: end,
          timezone: body.timezone || "Pacific/Auckland",
          region: "lk",
          currency: "LKR",
          amountMinor,
          /* 20% platform commission, the locked rate. */
          commissionMinor: Math.round(amountMinor * 0.2),
          guestName: cap(body.student.name, 200),
          guestEmail: cap(body.student.email, 320),
          guestPhone: cap(body.student.phone, 40),
          guestCountry: cap(body.student.country, 100),
          guestSubject: cap(body.student.subject, 200),
          guestNotes: cap(body.student.notes, 2000),
          packageId: cap(body.packageId, 100),
          packageLabel: cap(body.packageName, 200),
        })
        .returning({ id: bookings.id });

      await tx
        .insert(payments)
        .values({
          bookingId: row.id,
          provider,
          status: settled ? "paid" : "pending",
          orderId: cap(body.payment?.orderId, 100) ?? reference,
          providerPaymentId,
          amountMinor,
          currency: "LKR",
          region: "lk",
          paidAt: settled ? new Date() : null,
          rawPayload: body.payment ?? null,
        })
        /* A replayed notification must be a no-op, not something that takes
           the booking row down with it. */
        .onConflictDoNothing({
          target: [payments.provider, payments.providerPaymentId],
        });
    });
  } catch (error) {
    console.error(
      "[booking] PAID BUT NOT PERSISTED, create this booking by hand:",
      JSON.stringify({
        reference,
        payment: body.payment,
        package: body.packageName,
        student: body.student,
        startISO: start.toISOString(),
        endISO: end.toISOString(),
        timezone: body.timezone,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as BookingRequest | null;

  if (
    !body?.startISO ||
    !body.student ||
    !body.student.name?.trim() ||
    !isEmail(body.student.email) ||
    !body.student.phone?.trim()
  ) {
    return NextResponse.json(
      { error: "Name, a valid email, phone and a session time are all required." },
      { status: 400 },
    );
  }

  const start = new Date(body.startISO);
  if (Number.isNaN(start.getTime())) {
    return NextResponse.json({ error: "Invalid session time." }, { status: 400 });
  }
  if (start.getTime() < Date.now()) {
    return NextResponse.json({ error: "That session time has already passed." }, { status: 400 });
  }

  const duration = Number(body.durationMinutes) || 60;
  const end = addMinutes(start, duration);
  const ref = reference();
  const timezone = body.timezone || "Pacific/Auckland";
  const localStart = format(toZonedTime(start, timezone), "EEEE d MMMM yyyy 'at' h:mm a");

  const summary = `${body.packageName}, ${body.student.name}`;
  const description = [
    `One-to-one coaching session with ${site.tutor}.`,
    "",
    `Package: ${body.packageName}`,
    `Focus: ${body.student.subject || "To be confirmed"}`,
    `Student: ${body.student.name} (${body.student.email}, ${body.student.phone})`,
    `Country: ${body.student.country || "Not given"}`,
    body.student.notes ? `Notes: ${body.student.notes}` : "",
    "",
    `Local time: ${localStart} (${timezone})`,
    `Booking reference: ${ref}`,
    `Payment: ${body.payment?.status ?? "DEMO"} · ${body.payment?.orderId ?? "n/a"}`,
  ]
    .filter(Boolean)
    .join("\n");

  await persistBooking({ reference: ref, body, start, end });

  let meetingLink = "";
  let calendarMode: BookingResult["calendarMode"] = "demo";
  let calendarError: string | undefined;

  if (googleConfigured()) {
    try {
      const event = await createCalendarEvent({
        reference: ref,
        summary,
        description,
        startISO: start.toISOString(),
        endISO: end.toISOString(),
        timezone,
        attendeeEmail: body.student.email,
        attendeeName: body.student.name,
      });
      meetingLink = event.meetingLink;
      calendarMode = "google";
    } catch (error) {
      /* The payment has already been captured by the time we get here, so this
         must not fail the request, and it must not be reported as demo mode.
         Mark it, and log everything needed to create the session by hand. */
      calendarMode = "failed";
      /* The detail goes to the server log only. The browser gets a generic
         string so a provider error message never reaches the page. */
      const detail = error instanceof Error ? error.message : "Calendar sync failed";
      calendarError = "The calendar invite could not be created automatically.";
      console.error(
        "[booking] PAID BUT NOT CALENDARED, create this session by hand:",
        JSON.stringify({
          reference: ref,
          payment: body.payment,
          package: body.packageName,
          student: body.student,
          startISO: start.toISOString(),
          endISO: end.toISOString(),
          timezone,
          error: detail,
        }),
      );
    }
  } else {
    calendarError = "Google Calendar credentials are not configured, running in demo mode.";
  }

  /* A placeholder link is fine for a demo walkthrough. After a real payment it
     is not: a link that silently fails is worse than no link at all. */
  if (!meetingLink && calendarMode === "demo") {
    meetingLink = `https://meet.google.com/lookup/${ref.toLowerCase().replace(/[^a-z0-9]/g, "")}`;
  }

  const eventInput = {
    reference: ref,
    title: `Coaching session, ${body.packageName}`,
    description: `One-to-one session with ${site.tutor}. Focus: ${body.student.subject || "to be confirmed"}.`,
    startISO: start.toISOString(),
    endISO: end.toISOString(),
    meetingLink,
    attendeeEmail: body.student.email,
  };

  const result: BookingResult = {
    reference: ref,
    startISO: start.toISOString(),
    endISO: end.toISOString(),
    timezone,
    meetingLink,
    calendarMode,
    calendarError,
    paymentRef: body.payment?.orderId,
    googleCalendarUrl: googleCalendarUrl(eventInput),
    ics: buildIcs(eventInput),
  };

  return NextResponse.json(result);
}
