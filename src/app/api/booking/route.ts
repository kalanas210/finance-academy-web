import { NextResponse } from "next/server";
import { addMinutes, format } from "date-fns";
import { toZonedTime } from "date-fns-tz";
import type { BookingRequest, BookingResult } from "@/lib/booking-types";
import { buildIcs, googleCalendarUrl } from "@/lib/calendar-links";
import { createCalendarEvent, googleConfigured } from "@/lib/google-calendar";
import { site } from "@/lib/site";

export const dynamic = "force-dynamic";

function reference() {
  const stamp = Date.now().toString(36).toUpperCase().slice(-5);
  const rand = Math.floor(Math.random() * 46_656)
    .toString(36)
    .toUpperCase()
    .padStart(3, "0");
  return `JP-${stamp}${rand}`;
}

function isEmail(value: unknown): value is string {
  return typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value);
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
