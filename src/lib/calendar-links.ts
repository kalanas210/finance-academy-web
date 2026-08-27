import { site } from "./site";

/**
 * The .ics builder.
 *
 * One export, `buildIcs`. The "Add to Google Calendar" template URL that used
 * to live beside it went with the single-tutor booking route: it sent the
 * lesson to a third party's calendar service, and the only page that rendered
 * it is gone.
 *
 * S4 creates no meeting link at all. Whereby rooms arrive in S5, so this file
 * emits no LOCATION and no join line, rather than a placeholder somebody would
 * later have to notice was fake.
 */

function stampUTC(iso: string) {
  return new Date(iso).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
}

function escapeIcs(value: string) {
  return value.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Folds one content line to 75 octets, per RFC 5545 section 3.1.
 *
 * Octets, not characters: the limit is on bytes, and a teacher's name or a gig
 * title can easily carry Sinhala, Tamil or an accented Latin letter, each of
 * which is two to four bytes. Splitting mid-sequence would put half a character
 * on each line and some parsers reject the file outright, so the cut backs up
 * off any continuation byte (10xxxxxx) before it is taken.
 *
 * A continuation line starts with one space, and that space counts toward the
 * 75, which is why every line after the first gets 74 bytes of content.
 */
function foldLine(line: string): string {
  const bytes = encoder.encode(line);
  if (bytes.length <= 75) return line;

  const parts: string[] = [];
  let offset = 0;
  let limit = 75;

  while (offset < bytes.length) {
    let end = Math.min(offset + limit, bytes.length);
    while (end > offset && end < bytes.length && (bytes[end] & 0xc0) === 0x80) end -= 1;
    parts.push(decoder.decode(bytes.subarray(offset, end)));
    offset = end;
    limit = 74;
  }

  return parts.join("\r\n ");
}

export type EventInput = {
  reference: string;
  title: string;
  description: string;
  startISO: string;
  endISO: string;
  attendeeEmail: string;
  attendeeName?: string;
  /**
   * The teacher's display name. The mailbox stays the platform's: putting a
   * teacher's address in a file the student downloads routes straight around
   * the off-platform-contact rule the chat filters enforce.
   */
  organiserName?: string;
  /** Defaults to site.email. Must remain a platform address. */
  organiserEmail?: string;
  /** bookings.ics_sequence. Incremented on reschedule so calendars UPDATE. */
  sequence?: number;
  /** REQUEST for a booking or a reschedule, CANCEL for a cancellation. */
  method?: "REQUEST" | "CANCEL";
  alarmMinutes?: number;
};

/**
 * The calendar invitation attached to a booking email.
 *
 * Three things here are load-bearing for a marketplace, and all three were
 * wrong in the single-tutor version:
 *
 *  - METHOD:REQUEST rather than PUBLISH. PUBLISH means "here is an event you
 *    may copy"; an invitation with an ATTENDEE and an RSVP is a REQUEST, and
 *    some clients quietly ignore the RSVP on a PUBLISH.
 *  - SEQUENCE, taken from bookings.ics_sequence. A reschedule keeps the same
 *    booking reference, so it re-sends the same UID. Without a higher SEQUENCE
 *    Outlook and Apple Calendar treat that as a duplicate and the student ends
 *    up with two lessons in their calendar, one of them at the old time.
 *  - ORGANIZER carries the teacher's name but the platform's mailbox. Reply
 *    routing that reaches a teacher's personal inbox would hand every student
 *    an off-platform address, which is exactly what the safety rules exist to
 *    prevent.
 */
export function buildIcs(e: EventInput) {
  const method = e.method ?? "REQUEST";
  const cancelled = method === "CANCEL";
  const alarmMinutes = e.alarmMinutes ?? 30;

  /* No join line. S4 books the lesson and nothing more; the room is S5's. */
  const description = [e.description, `Reference: ${e.reference}`].join("\n");

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Lemon Learning//Booking//EN",
    "CALSCALE:GREGORIAN",
    `METHOD:${method}`,
    "BEGIN:VEVENT",
    `UID:${e.reference}@lemonlearning`,
    `DTSTAMP:${stampUTC(new Date().toISOString())}`,
    `DTSTART:${stampUTC(e.startISO)}`,
    `DTEND:${stampUTC(e.endISO)}`,
    `SEQUENCE:${Math.max(0, Math.trunc(e.sequence ?? 0))}`,
    `STATUS:${cancelled ? "CANCELLED" : "CONFIRMED"}`,
    `SUMMARY:${escapeIcs(e.title)}`,
    `DESCRIPTION:${escapeIcs(description)}`,
    `ORGANIZER;CN=${escapeIcs(e.organiserName ?? site.name)}:mailto:${e.organiserEmail ?? site.email}`,
    `ATTENDEE;CN=${escapeIcs(e.attendeeName ?? "Student")};RSVP=TRUE:mailto:${e.attendeeEmail}`,
    /* A cancellation carries no reminder: there is nothing left to remind
       anyone about, and a client that kept the alarm would still buzz. */
    ...(cancelled
      ? []
      : [
          "BEGIN:VALARM",
          `TRIGGER:-PT${alarmMinutes}M`,
          "ACTION:DISPLAY",
          `DESCRIPTION:${escapeIcs(`Your lesson starts in ${alarmMinutes} minutes`)}`,
          "END:VALARM",
        ]),
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  return lines.map(foldLine).join("\r\n");
}
