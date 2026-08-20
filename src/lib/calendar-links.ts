import { site } from "./site";

function stampUTC(iso: string) {
  return new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function escapeIcs(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

type EventInput = {
  reference: string;
  title: string;
  description: string;
  startISO: string;
  endISO: string;
  /** Empty when no real event was created, so both builders omit the join line. */
  meetingLink: string;
  attendeeEmail: string;
};

/** "Add to Google Calendar" template URL, works without any API access. */
export function googleCalendarUrl(e: EventInput) {
  const details = [e.description, ""];
  if (e.meetingLink) details.push(`Join: ${e.meetingLink}`);
  details.push(`Reference: ${e.reference}`);

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: e.title,
    dates: `${stampUTC(e.startISO)}/${stampUTC(e.endISO)}`,
    details: details.join("\n"),
    ...(e.meetingLink ? { location: e.meetingLink } : {}),
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** A downloadable .ics so Outlook / Apple Calendar users are covered too. */
export function buildIcs(e: EventInput) {
  const description = [e.description];
  if (e.meetingLink) description.push(`Join: ${e.meetingLink}`);
  description.push(`Reference: ${e.reference}`);

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Finance Academy//Booking//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${e.reference}@financeacademy`,
    `DTSTAMP:${stampUTC(new Date().toISOString())}`,
    `DTSTART:${stampUTC(e.startISO)}`,
    `DTEND:${stampUTC(e.endISO)}`,
    `SUMMARY:${escapeIcs(e.title)}`,
    `DESCRIPTION:${escapeIcs(description.join("\n"))}`,
    ...(e.meetingLink ? [`LOCATION:${escapeIcs(e.meetingLink)}`] : []),
    `ORGANIZER;CN=${escapeIcs(site.tutor)}:mailto:${site.email}`,
    `ATTENDEE;CN=Student;RSVP=TRUE:mailto:${e.attendeeEmail}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT30M",
    "ACTION:DISPLAY",
    "DESCRIPTION:Coaching session starts in 30 minutes",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.join("\r\n");
}
