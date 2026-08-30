import { site } from "./site";

/**
 * The .ics builder.
 *
 * One export, `buildIcs`. The "Add to Google Calendar" template URL that used
 * to live beside it went with the single-tutor booking route: it sent the
 * lesson to a third party's calendar service, and the only page that rendered
 * it is gone.
 *
 * The join link, from S5 on, is `joinUrl`, and it is always an absolute
 * `/lessons/<id>` address on this site. There is no Meet link, no Zoom link and
 * no Whereby room url in here on purpose: the room is created per lesson,
 * released when a lesson is cancelled and rebuilt when one is moved, so a raw
 * provider url written into somebody's calendar in August is a dead door in
 * September. Our own page resolves the current room every time it is opened,
 * and it is the only address that stays true for the life of the booking.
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
  /**
   * The absolute `/lessons/<id>` url, or omitted.
   *
   * Omitted for a legacy guest booking with no lesson session behind it, which
   * is the only case that produces one. Never a provider url: see the note at
   * the top of the file.
   */
  joinUrl?: string;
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

  /* The join line goes in the description as well as in LOCATION, because the
     two are read by different clients: Apple Calendar surfaces LOCATION as a
     tappable "Join", while a plain-text agenda email from Outlook shows the
     description and nothing else. */
  const description = [
    e.description,
    ...(e.joinUrl ? [`Join your lesson: ${e.joinUrl}`] : []),
    `Reference: ${e.reference}`,
  ].join("\n");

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
    /* Pushed through the same `lines` array as everything else so `foldLine`
       wraps it. A url is easily longer than the 75 octets RFC 5545 allows on a
       content line, and one concatenated into the output unfolded produces a
       file some clients reject outright. */
    ...(e.joinUrl ? [`LOCATION:${escapeIcs(e.joinUrl)}`] : []),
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
