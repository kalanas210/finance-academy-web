import "server-only";
import { Resend, type Attachment } from "resend";
import type { BookingNotification, CheckoutProvider } from "@/lib/booking/api-types";
import { buildIcs } from "@/lib/calendar-links";
import { formatMinor, splitCommission } from "@/lib/money";
import {
  formatUtcOffset,
  isValidTimezone,
  timezoneLabel,
  zonedTimeLabel,
} from "@/lib/booking/timezones";
import { site } from "@/lib/site";
/* The retention period is quoted to a parent in the consent email and to both
   parties in every booking email, which makes those messages a written promise
   somebody keeps in their inbox. Reading the number from the one constant the
   sweep deletes on means the promise cannot outlive the policy. */
import { RECORDING_RETENTION_DAYS } from "@/lib/whereby";

/**
 * Transactional email.
 *
 * Resend is optional, exactly like Stripe and PayHere. With no
 * RESEND_API_KEY the message is printed to the server console instead of being
 * sent, which is how the parental consent link gets read in local development.
 * Nothing in the app should ever fail because an email did not go out.
 */

export function emailConfigured() {
  return Boolean(process.env.RESEND_API_KEY);
}

/* The Resend constructor throws synchronously on a missing key, so it can only
   be built behind the guard, never at module scope. */
let cached: Resend | null = null;

function client() {
  if (!emailConfigured()) return null;
  if (!cached) cached = new Resend(process.env.RESEND_API_KEY as string);
  return cached;
}

function from() {
  return process.env.EMAIL_FROM ?? `${site.name} <onboarding@resend.dev>`;
}

/** Absolute base for links inside emails. Relative URLs do not work in mail. */
export function siteUrl() {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

export type SendResult =
  | { ok: true; id: string }
  | { ok: true; skipped: true }
  | { ok: false; error: string };

export async function sendEmail({
  to,
  subject,
  html,
  text,
  replyTo,
  attachments,
}: {
  to: string;
  subject: string;
  html: string;
  text: string;
  replyTo?: string;
  /**
   * Resend caps a message at 40MB of attachments, which a one kilobyte
   * calendar invitation is never going to trouble. Note that these do NOT
   * survive the keyless path: with no API key only the plain-text body is
   * printed, so the console is no way to check an attachment.
   */
  attachments?: Attachment[];
}): Promise<SendResult> {
  const resend = client();

  if (!resend) {
    /* Not an error. The developer needs to see the body, above all the link
       inside it, so the whole plain-text version goes to the console. */
    console.info(
      `\n[email] RESEND_API_KEY is not set, nothing was sent.\n  to: ${to}\n  subject: ${subject}\n${text
        .split("\n")
        .map((line) => `  | ${line}`)
        .join("\n")}\n`,
    );
    return { ok: true, skipped: true };
  }

  try {
    const result = await resend.emails.send({
      from: from(),
      to,
      subject,
      html,
      text,
      ...(replyTo ? { replyTo } : {}),
      ...(attachments?.length ? { attachments } : {}),
    });

    if (result.error) {
      console.error("[email] send failed:", result.error.name, result.error.message);
      return { ok: false, error: result.error.message };
    }
    return { ok: true, id: result.data.id };
  } catch (error) {
    /* The SDK returns errors rather than throwing, but a DNS failure inside
       fetch still can. An email is never worth failing a request over. */
    const message = error instanceof Error ? error.message : "Email send failed";
    console.error("[email] send threw:", message);
    return { ok: false, error: message };
  }
}

/* ────────────────────────────────────────────────────────────────────────────
   Templates

   Inline styles only: every mail client strips a stylesheet. The palette is
   the site's own, from globals.css, so an email looks like the place it came
   from. No letter-spaced capitals, and no em dashes, same as the site.
   ──────────────────────────────────────────────────────────────────────────── */

const PINE = "#11291c";        /* pine-900 */
const INK_STRONG = "#131f17";  /* ink-900 */
const INK = "#223127";         /* ink-800 */
const INK_SOFT = "#5f6d63";    /* ink-500 */
const CANVAS = "#fbfaf2";      /* canvas */
const LINE = "#e8e4d3";        /* line */
const LEMON = "#f0d321";       /* accent-400 */
/* The chrome surface the header and drawer use. Not a globals.css token yet,
   which is why it is spelled out in both places. */
const CARD = "#fffdf6";

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * The shared shell: lemon rule, wordmark, content card, quiet footer.
 *
 * `reason` is the closing line that tells the reader why this email reached
 * them. It defaults to the account sentence the first four templates were
 * written around, so none of them changed; a booking email overrides it,
 * because "an account was created" is simply not why a receipt arrived.
 */
function layout({
  heading,
  body,
  reason,
}: {
  heading: string;
  body: string;
  reason?: string;
}) {
  const footerReason =
    reason ?? `You are receiving this because an account was created at ${escapeHtml(siteUrl())}.`;

  return `<!doctype html>
<html lang="en">
  <body style="margin:0;padding:0;background:${CANVAS};font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:${INK};">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${CANVAS};padding:32px 16px;">
      <tr>
        <td align="center">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:${CARD};border:1px solid ${LINE};border-top:3px solid ${LEMON};border-radius:9px;">
            <tr>
              <td style="padding:28px 32px 0 32px;">
                <p style="margin:0;font-size:18px;font-weight:600;letter-spacing:-0.03em;color:${PINE};">${site.name}</p>
              </td>
            </tr>
            <tr>
              <td style="padding:20px 32px 32px 32px;">
                <h1 style="margin:0 0 16px 0;font-size:22px;line-height:1.25;font-weight:600;letter-spacing:-0.03em;color:${INK_STRONG};">${heading}</h1>
                ${body}
              </td>
            </tr>
          </table>
          <p style="max-width:560px;margin:20px auto 0 auto;font-size:12px;line-height:1.6;color:${INK_SOFT};text-align:center;">
            ${site.name}, ${site.location}<br />
            ${footerReason}
          </p>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

function paragraph(text: string) {
  return `<p style="margin:0 0 14px 0;font-size:15px;line-height:1.65;color:${INK};">${text}</p>`;
}

function quiet(text: string) {
  return `<p style="margin:0 0 14px 0;font-size:13px;line-height:1.6;color:${INK_SOFT};">${text}</p>`;
}

/** Lemon fill, pine text, small radius. The site's primary button. */
function button(href: string, label: string) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:22px 0;">
    <tr>
      <td style="background:${LEMON};border-radius:6px;">
        <a href="${escapeHtml(href)}" style="display:inline-block;padding:15px 26px;font-size:15px;font-weight:600;color:${PINE};text-decoration:none;">${label}</a>
      </td>
    </tr>
  </table>`;
}

function divider() {
  return `<hr style="border:none;border-top:1px solid ${LINE};margin:24px 0;" />`;
}

/* ── Welcome ─────────────────────────────────────────────────────────────── */

export async function sendWelcomeEmail({
  to,
  name,
  restricted,
}: {
  to: string;
  name: string;
  restricted: boolean;
}) {
  const dashboard = `${siteUrl()}/account`;
  const first = name.trim().split(/\s+/)[0] || "there";

  const waiting = restricted
    ? paragraph(
        "One thing first: we have emailed your parent or guardian to ask for their approval. Until they confirm it, you can look around the site, but booking lessons, messaging teachers and joining a lesson stay switched off.",
      )
    : paragraph("Your account is ready to use.");

  const html = layout({
    heading: `Welcome to ${site.name}, ${escapeHtml(first)}`,
    body: [
      paragraph("Thanks for signing up. Your account is set up and waiting for you."),
      waiting,
      button(dashboard, "Open your account"),
      divider(),
      quiet(
        "If you did not create this account, reply to this email and we will remove it straight away.",
      ),
    ].join("\n"),
  });

  const text = [
    `Welcome to ${site.name}, ${first}`,
    "",
    "Thanks for signing up. Your account is set up and waiting for you.",
    restricted
      ? "We have emailed your parent or guardian to ask for their approval. Until they confirm it, you can look around the site, but booking, messaging and joining lessons stay switched off."
      : "Your account is ready to use.",
    "",
    `Open your account: ${dashboard}`,
    "",
    "If you did not create this account, reply to this email and we will remove it straight away.",
  ].join("\n");

  return sendEmail({ to, subject: `Welcome to ${site.name}`, html, text });
}

/* ── Parental consent ────────────────────────────────────────────────────── */

export function consentUrl(token: string) {
  return `${siteUrl()}/consent/${token}`;
}

export async function sendParentalConsentEmail({
  to,
  parentName,
  studentName,
  token,
}: {
  to: string;
  parentName: string | null;
  studentName: string;
  token: string;
}) {
  const url = consentUrl(token);
  const greeting = parentName?.trim() ? escapeHtml(parentName.trim().split(/\s+/)[0]) : "Hello";

  const html = layout({
    heading: `${escapeHtml(studentName)} would like to learn with ${site.name}`,
    body: [
      paragraph(
        `${greeting}, ${escapeHtml(studentName)} has created a student account and gave this address as their parent or guardian.`,
      ),
      paragraph("Because they are under 16, we need your approval before they can use it. We are asking you to agree to three things:"),
      `<ul style="margin:0 0 14px 0;padding-left:20px;font-size:15px;line-height:1.7;color:${INK};">
        <li>Your child holding a student account with us.</li>
        <li>The information we collect to run it: their name, email, date of birth and lesson history.</li>
        <li>Lessons being recorded. Every lesson is recorded automatically for safety, kept for ${RECORDING_RETENTION_DAYS} days, then deleted.</li>
      </ul>`,
      button(url, "Review and give approval"),
      quiet(`If the button does not work, paste this into your browser: ${escapeHtml(url)}`),
      divider(),
      paragraph(
        "Until you approve, the account can browse the site but cannot book a lesson, message a teacher or join a lesson.",
      ),
      quiet(
        "If you were not expecting this email, you can ignore it and nothing will happen. Reply to this message if you would like the account removed.",
      ),
    ].join("\n"),
  });

  const text = [
    `${studentName} would like to learn with ${site.name}`,
    "",
    `${studentName} has created a student account and gave this address as their parent or guardian.`,
    "Because they are under 16, we need your approval before they can use it.",
    "",
    "You would be agreeing to:",
    "  - Your child holding a student account with us.",
    "  - The information we collect to run it: name, email, date of birth and lesson history.",
    `  - Lessons being recorded. Every lesson is recorded automatically for safety, kept for ${RECORDING_RETENTION_DAYS} days, then deleted.`,
    "",
    `Review and give approval: ${url}`,
    "",
    "Until you approve, the account can browse the site but cannot book a lesson, message a teacher or join a lesson.",
    "",
    "If you were not expecting this email you can ignore it and nothing will happen.",
  ].join("\n");

  return sendEmail({
    to,
    subject: `Approval needed for ${studentName} on ${site.name}`,
    html,
    text,
  });
}

/** Sent to the student once a parent has approved. */
export async function sendConsentApprovedEmail({
  to,
  studentName,
}: {
  to: string;
  studentName: string;
}) {
  const dashboard = `${siteUrl()}/account`;
  const first = studentName.trim().split(/\s+/)[0] || "there";

  const html = layout({
    heading: "You are all set",
    body: [
      paragraph(
        `Good news ${escapeHtml(first)}, your parent or guardian has approved your account. Booking, messaging and lessons are now open to you.`,
      ),
      button(dashboard, "Open your account"),
    ].join("\n"),
  });

  const text = [
    "You are all set",
    "",
    `Good news ${first}, your parent or guardian has approved your account. Booking, messaging and lessons are now open to you.`,
    "",
    `Open your account: ${dashboard}`,
  ].join("\n");

  return sendEmail({ to, subject: `Your ${site.name} account is approved`, html, text });
}

/* ── Generic notification ────────────────────────────────────────────────── */

/**
 * The fallback template for anything that does not warrant its own design.
 * Later sessions build receipts, reminders and report notices on top of it.
 */
export async function sendNotificationEmail({
  to,
  subject,
  heading,
  lines,
  action,
}: {
  to: string;
  subject: string;
  heading: string;
  lines: string[];
  action?: { href: string; label: string };
}) {
  const html = layout({
    heading: escapeHtml(heading),
    body: [
      ...lines.map((line) => paragraph(escapeHtml(line))),
      action ? button(action.href, escapeHtml(action.label)) : "",
    ]
      .filter(Boolean)
      .join("\n"),
  });

  const text = [heading, "", ...lines, action ? `\n${action.label}: ${action.href}` : ""]
    .filter(Boolean)
    .join("\n");

  return sendEmail({ to, subject, html, text });
}

/* ────────────────────────────────────────────────────────────────────────────
   Booking notices

   One entry point, `sendBookingNotifications`, covering the three moments a
   lesson changes hands: it is booked, it is moved, it is cancelled. Both
   people get their own message, each written in their own time zone, each
   carrying its own calendar attachment.

   The join link in all of them is `booking.lessonUrl`, an absolute
   /lessons/<id> address on this site, and it is the same one for the student
   and the teacher: that page works out which door each of them gets. No mail
   ever carries a Whereby url. Rooms are created, released on cancellation and
   rebuilt on a reschedule, so a provider url sent in an email is a link that
   goes dead the first time anybody moves the lesson. The two cancellation
   templates carry no join button at all, because there is nothing left to
   join.

   Nothing in here is allowed to throw. Every caller schedules it inside
   `after()`, behind a 200 that has already been earned by a committed
   database transaction, so an exception escaping this file would surface as
   an unhandled rejection in a request that actually succeeded.
   ──────────────────────────────────────────────────────────────────────────── */

export type BookingEmailKind = "created" | "cancelled" | "rescheduled";

/** "Amara Silva" to "Amara", and never to an empty string. */
function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || "there";
}

/** An unknown zone renders in UTC rather than throwing inside Intl. */
function safeZone(zone: string) {
  return isValidTimezone(zone) ? zone : "UTC";
}

/** "Tuesday 3 September 2026", in the zone asked for. */
function dayLabel(instant: Date, zone: string) {
  return new Intl.DateTimeFormat("en-NZ", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: safeZone(zone),
  }).format(instant);
}

/** "Tuesday 3 September 2026, 5:30 PM to 6:30 PM". */
function whenLabel(startsAt: Date, endsAt: Date, zone: string) {
  const safe = safeZone(zone);
  return `${dayLabel(startsAt, safe)}, ${zonedTimeLabel(startsAt, safe)} to ${zonedTimeLabel(endsAt, safe)}`;
}

/**
 * "Auckland, New Zealand (UTC+12:00)".
 *
 * The offset is read at the lesson instant rather than at send time. A booking
 * made in March for a lesson in May would otherwise print the offset that
 * applied on the day the email went out, which is an hour wrong on either side
 * of a daylight saving change, and that is exactly the sort of quiet
 * disagreement that leaves somebody sitting in an empty room.
 */
function zoneCaption(zone: string, at: Date) {
  const safe = safeZone(zone);
  const offset = formatUtcOffset(safe, at);
  return offset ? `${timezoneLabel(safe)} (${offset})` : timezoneLabel(safe);
}

/** What the student paid, said plainly, including when nothing moved. */
function amountLabel(
  provider: CheckoutProvider,
  amountMinor: number,
  currency: BookingNotification["currency"],
) {
  if (amountMinor <= 0) return "Nothing to pay";
  const money = formatMinor(amountMinor, currency);
  /* A simulated or hand recorded payment must never read like a charge. An
     installation with no provider keys produces real bookings with no money
     behind them, and a receipt is the worst possible place to leave that
     ambiguous. */
  if (provider === "simulated") return `${money} (simulated, no card was charged)`;
  if (provider === "manual") return `${money} (recorded by hand, not charged online)`;
  return money;
}

type DetailRow = { label: string; value: string };

/** The small two column facts table. Values arrive raw and are escaped here. */
function detailTable(rows: DetailRow[]) {
  const cells = rows
    .map(
      (row) => `<tr>
        <td style="padding:9px 14px 9px 0;font-size:13px;line-height:1.5;color:${INK_SOFT};vertical-align:top;border-bottom:1px solid ${LINE};">${escapeHtml(row.label)}</td>
        <td style="padding:9px 0;font-size:14px;line-height:1.5;font-weight:600;color:${INK_STRONG};vertical-align:top;border-bottom:1px solid ${LINE};">${escapeHtml(row.value)}</td>
      </tr>`,
    )
    .join("\n");

  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;margin:4px 0 20px 0;border-collapse:collapse;">${cells}</table>`;
}

/** The same rows again for the plain text part, which is never escaped. */
function detailLines(rows: DetailRow[]) {
  return rows.map((row) => `  ${row.label}: ${row.value}`);
}

/**
 * The calendar attachment.
 *
 * Built once per recipient so the ATTENDEE line names the person actually
 * reading it, while the UID stays the booking reference in both. That shared
 * UID, with the sequence carried on the booking row, is what lets a
 * rescheduled lesson move in place rather than arrive as a second event.
 *
 * ORGANIZER carries the teacher's name over the platform's mailbox. A
 * teacher's own address in a file the student saves would hand out an
 * off platform contact route that the chat filters exist to close.
 */
function icsAttachment(input: {
  booking: BookingNotification;
  kind: BookingEmailKind;
  attendeeName: string;
  attendeeEmail: string;
}): Attachment {
  const { booking, kind } = input;
  const method = kind === "cancelled" ? "CANCEL" : "REQUEST";

  const ics = buildIcs({
    reference: booking.reference,
    title: booking.gigTitle,
    description: booking.subject
      ? `${booking.subject} with ${booking.teacherName}, booked through ${site.name}.`
      : `A lesson with ${booking.teacherName}, booked through ${site.name}.`,
    startISO: booking.startsAt,
    endISO: booking.endsAt,
    attendeeEmail: input.attendeeEmail,
    attendeeName: input.attendeeName,
    organiserName: booking.teacherName,
    /* `|| undefined` rather than the value straight through: an empty string is
       what a legacy guest booking with no lesson session produces, and an empty
       LOCATION line in an .ics reads to some clients as a place called nothing.
       A cancellation still carries it, and that is correct: the event being
       withdrawn is the one that had this location, and a CANCEL whose fields
       disagree with the REQUEST it withdraws is the sort of thing Outlook
       quietly ignores. */
    joinUrl: booking.lessonUrl || undefined,
    sequence: booking.icsSequence,
    method,
  });

  return {
    filename: `lemon-learning-${booking.reference}.ics`,
    content: Buffer.from(ics, "utf-8"),
    /* Set explicitly rather than left to be derived from the file extension,
       because the method= parameter is what tells a mail client whether this
       is an invitation or the withdrawal of one. Deliberately no contentId:
       that would make it an inline cid: part instead of a saveable file. */
    contentType: `text/calendar; method=${method}; charset=utf-8`,
  };
}

type Composed = { subject: string; html: string; text: string };

/** Why this email arrived. The shell's default sentence is about signup. */
const BOOKING_REASON = "You are receiving this because of a lesson booked on your account.";

/* ── The student's copy ──────────────────────────────────────────────────── */

function composeForStudent(input: {
  kind: BookingEmailKind;
  booking: BookingNotification;
  previousStartsAt?: string;
  refundMessage?: string;
}): Composed {
  const { kind, booking } = input;
  const start = new Date(booking.startsAt);
  const end = new Date(booking.endsAt);
  const zone = booking.studentTimezone;
  const when = whenLabel(start, end, zone);
  const first = firstName(booking.studentName);

  const rows: DetailRow[] = [
    { label: "Lesson", value: booking.gigTitle },
    { label: "Teacher", value: booking.teacherName },
    { label: kind === "cancelled" ? "Was" : "When", value: when },
    { label: "Time zone", value: zoneCaption(zone, start) },
    { label: "Length", value: `${booking.durationMinutes} minutes` },
    ...(kind === "cancelled"
      ? []
      : [
          {
            label: "Paid",
            value: amountLabel(booking.provider, booking.amountMinor, booking.currency),
          },
        ]),
    { label: "Reference", value: booking.reference },
  ];

  if (kind === "cancelled") {
    const refund = input.refundMessage ?? "";
    const heading = "This lesson is cancelled";

    const html = layout({
      heading,
      reason: BOOKING_REASON,
      body: [
        paragraph(
          `${escapeHtml(first)}, your lesson with ${escapeHtml(booking.teacherName)} is cancelled and the time has been given back.`,
        ),
        detailTable(rows),
        refund ? paragraph(escapeHtml(refund)) : "",
        button(`${siteUrl()}/teachers`, "Find another time"),
        quiet(
          "The calendar update attached takes the lesson out of your own calendar when you open it.",
        ),
        divider(),
        quiet("If you did not expect this, reply to this email and we will look into it with you."),
      ]
        .filter(Boolean)
        .join("\n"),
    });

    const text = [
      heading,
      "",
      `${first}, your lesson with ${booking.teacherName} is cancelled and the time has been given back.`,
      "",
      ...detailLines(rows),
      ...(refund ? ["", refund] : []),
      "",
      `Find another time: ${siteUrl()}/teachers`,
      "",
      "If you did not expect this, reply to this email and we will look into it with you.",
    ].join("\n");

    return { subject: `Your lesson on ${dayLabel(start, zone)} is cancelled`, html, text };
  }

  if (kind === "rescheduled") {
    const heading = "Your lesson has moved";
    const previous = previousWhen(input.previousStartsAt, booking.durationMinutes, zone);

    const html = layout({
      heading,
      reason: BOOKING_REASON,
      body: [
        paragraph(
          previous
            ? `${escapeHtml(first)}, your lesson with ${escapeHtml(booking.teacherName)} has moved from ${escapeHtml(previous)}.`
            : `${escapeHtml(first)}, your lesson with ${escapeHtml(booking.teacherName)} has moved to a new time.`,
        ),
        detailTable(rows),
        /* The room first, above the booking page. A student reading this two
           minutes before the new time wants the door, not the paperwork. */
        ...(booking.lessonUrl ? [button(booking.lessonUrl, "Open the lesson room")] : []),
        button(booking.manageUrl, "See your booking"),
        ...(booking.lessonUrl
          ? [
              quiet(
                "The lesson runs on that page, in your browser. There is nothing to install and no other link to keep track of, and the lesson is recorded.",
              ),
            ]
          : []),
        quiet(
          "The invitation attached is an update to the one you already have, so your calendar moves this lesson rather than adding a second one.",
        ),
        divider(),
        quiet("Nothing about the payment changes when a lesson moves."),
      ].join("\n"),
    });

    const text = [
      heading,
      "",
      previous
        ? `${first}, your lesson with ${booking.teacherName} has moved from ${previous}.`
        : `${first}, your lesson with ${booking.teacherName} has moved to a new time.`,
      "",
      ...detailLines(rows),
      "",
      ...(booking.lessonUrl ? [`Open the lesson room: ${booking.lessonUrl}`, ""] : []),
      `See your booking: ${booking.manageUrl}`,
      "",
      ...(booking.lessonUrl
        ? [
            "The lesson runs on that page, in your browser. There is nothing to install and no other link to keep track of, and the lesson is recorded.",
          ]
        : []),
      "The invitation attached is an update to the one you already have, so your calendar moves this lesson rather than adding a second one.",
      "Nothing about the payment changes when a lesson moves.",
    ].join("\n");

    return { subject: `Your lesson has moved to ${dayLabel(start, zone)}`, html, text };
  }

  const heading = "Your lesson is booked";

  const html = layout({
    heading,
    reason: BOOKING_REASON,
    body: [
      paragraph(
        `Good news ${escapeHtml(first)}, ${escapeHtml(booking.teacherName)} has your booking and this time is held for you.`,
      ),
      detailTable(rows),
      /* Above "See your booking" on purpose. This is the link the student will
         come back to this email for on the day. */
      ...(booking.lessonUrl ? [button(booking.lessonUrl, "Open the lesson room")] : []),
      button(booking.manageUrl, "See your booking"),
      ...(booking.lessonUrl
        ? [
            quiet(
              "The lesson runs on that page, in your browser. There is nothing to install and no other link to keep track of. The room opens shortly before the start.",
            ),
            quiet(
              `Lessons are recorded automatically. The recording is kept for ${RECORDING_RETENTION_DAYS} days and then deleted, and only an admin can view it, with every view logged.`,
            ),
          ]
        : []),
      quiet(
        "Your booking page holds everything we know about this lesson, and it is where you go to move it or cancel it.",
      ),
      quiet(
        "The calendar invitation is attached. Open it once and the lesson lands in your own calendar.",
      ),
      divider(),
      paragraph(
        "You can move or cancel this lesson for free up to 24 hours before it starts. Inside 24 hours the lesson is not refunded, though your teacher can choose to waive that.",
      ),
      quiet("If you were not expecting this email, reply to this message and we will look into it."),
    ].join("\n"),
  });

  const text = [
    heading,
    "",
    `Good news ${first}, ${booking.teacherName} has your booking and this time is held for you.`,
    "",
    ...detailLines(rows),
    "",
    ...(booking.lessonUrl ? [`Open the lesson room: ${booking.lessonUrl}`, ""] : []),
    `See your booking: ${booking.manageUrl}`,
    "",
    ...(booking.lessonUrl
      ? [
          "The lesson runs on that page, in your browser. There is nothing to install and no other link to keep track of. The room opens shortly before the start.",
          `Lessons are recorded automatically. The recording is kept for ${RECORDING_RETENTION_DAYS} days and then deleted, and only an admin can view it, with every view logged.`,
        ]
      : []),
    "Your booking page holds everything we know about this lesson, and it is where you go to move it or cancel it.",
    "The calendar invitation is attached. Open it once and the lesson lands in your own calendar.",
    "",
    "You can move or cancel this lesson for free up to 24 hours before it starts. Inside 24 hours the lesson is not refunded, though your teacher can choose to waive that.",
    "",
    "If you were not expecting this email, reply to this message and we will look into it.",
  ].join("\n");

  return { subject: `Your lesson with ${booking.teacherName} is booked`, html, text };
}

/* ── The teacher's copy ──────────────────────────────────────────────────── */

function composeForTeacher(input: {
  kind: BookingEmailKind;
  booking: BookingNotification;
  previousStartsAt?: string;
}): Composed {
  const { kind, booking } = input;
  const start = new Date(booking.startsAt);
  const end = new Date(booking.endsAt);
  const zone = booking.teacherTimezone;
  const when = whenLabel(start, end, zone);
  const first = firstName(booking.teacherName);
  const schedule = `${siteUrl()}/teacher/bookings`;

  /* The teacher reads their own clock and the student reads theirs. Where the
     two differ the email says so, rather than leaving each side to assume the
     other meant the same half past five. */
  const studentWhen =
    safeZone(booking.studentTimezone) === safeZone(zone)
      ? null
      : `${whenLabel(start, end, booking.studentTimezone)}, ${zoneCaption(booking.studentTimezone, start)}`;

  /* Gross and the teacher's own share, split with the same helper the ledger
     row is written from, so nobody is quoted one figure here and paid
     another. Omitted on a cancellation, where the money is decided by the
     policy rather than by the price. */
  const money: DetailRow[] =
    kind !== "cancelled" && booking.amountMinor > 0
      ? [
          {
            label: "Student paid",
            value: amountLabel(booking.provider, booking.amountMinor, booking.currency),
          },
          {
            label: "Your share",
            value: formatMinor(splitCommission(booking.amountMinor).netMinor, booking.currency),
          },
        ]
      : [];

  const rows: DetailRow[] = [
    { label: "Student", value: booking.studentName },
    { label: "Lesson", value: booking.gigTitle },
    { label: kind === "cancelled" ? "Was" : "When", value: when },
    { label: "Time zone", value: zoneCaption(zone, start) },
    { label: "Length", value: `${booking.durationMinutes} minutes` },
    ...money,
    { label: "Reference", value: booking.reference },
  ];

  if (kind === "cancelled") {
    const heading = "A lesson has been cancelled";

    const html = layout({
      heading,
      reason: BOOKING_REASON,
      body: [
        paragraph(
          `${escapeHtml(first)}, the lesson below is cancelled. That time is open again on your calendar.`,
        ),
        detailTable(rows),
        studentWhen
          ? quiet(`For ${escapeHtml(booking.studentName)} that was ${escapeHtml(studentWhen)}.`)
          : "",
        button(schedule, "Open your schedule"),
        quiet("The calendar update attached takes the lesson out of your own calendar."),
      ]
        .filter(Boolean)
        .join("\n"),
    });

    const text = [
      heading,
      "",
      `${first}, the lesson below is cancelled. That time is open again on your calendar.`,
      "",
      ...detailLines(rows),
      ...(studentWhen ? ["", `For ${booking.studentName} that was ${studentWhen}.`] : []),
      "",
      `Open your schedule: ${schedule}`,
      "",
      "The calendar update attached takes the lesson out of your own calendar.",
    ].join("\n");

    return { subject: `Cancelled: ${booking.gigTitle} with ${booking.studentName}`, html, text };
  }

  if (kind === "rescheduled") {
    const heading = "A lesson has moved";
    const previous = previousWhen(input.previousStartsAt, booking.durationMinutes, zone);

    const html = layout({
      heading,
      reason: BOOKING_REASON,
      body: [
        paragraph(
          previous
            ? `${escapeHtml(first)}, your lesson with ${escapeHtml(booking.studentName)} has moved from ${escapeHtml(previous)}.`
            : `${escapeHtml(first)}, your lesson with ${escapeHtml(booking.studentName)} has moved to a new time.`,
        ),
        detailTable(rows),
        studentWhen
          ? quiet(`For ${escapeHtml(booking.studentName)} that is ${escapeHtml(studentWhen)}.`)
          : "",
        /* The teacher gets the same /lessons/<id> address the student gets. The
           page hands them the host door and the student the guest one, so one
           link is correct for both and neither can be forwarded into the
           other's role. */
        booking.lessonUrl ? button(booking.lessonUrl, "Open the lesson room") : "",
        button(schedule, "Open your schedule"),
        quiet(
          "The invitation attached is an update to the one you already have, so your calendar moves this lesson rather than adding a second one.",
        ),
      ]
        .filter(Boolean)
        .join("\n"),
    });

    const text = [
      heading,
      "",
      previous
        ? `${first}, your lesson with ${booking.studentName} has moved from ${previous}.`
        : `${first}, your lesson with ${booking.studentName} has moved to a new time.`,
      "",
      ...detailLines(rows),
      ...(studentWhen ? ["", `For ${booking.studentName} that is ${studentWhen}.`] : []),
      "",
      ...(booking.lessonUrl ? [`Open the lesson room: ${booking.lessonUrl}`] : []),
      `Open your schedule: ${schedule}`,
    ].join("\n");

    return { subject: `Moved: ${booking.gigTitle} with ${booking.studentName}`, html, text };
  }

  const heading = "You have a new booking";

  const html = layout({
    heading,
    reason: BOOKING_REASON,
    body: [
      paragraph(
        `${escapeHtml(first)}, ${escapeHtml(booking.studentName)} has booked ${escapeHtml(booking.gigTitle)} with you.`,
      ),
      detailTable(rows),
      studentWhen
        ? quiet(`For ${escapeHtml(booking.studentName)} that is ${escapeHtml(studentWhen)}.`)
        : "",
      /* Same address as the student's, and the page decides which door each of
         them gets. The teacher's opens an hour early so they can set up. */
      booking.lessonUrl ? button(booking.lessonUrl, "Open the lesson room") : "",
      button(schedule, "Open your schedule"),
      booking.lessonUrl
        ? quiet(
            `The lesson runs on that page. It is recorded automatically, the recording is kept for ${RECORDING_RETENTION_DAYS} days and then deleted, and only an admin can view it.`,
          )
        : "",
      quiet("The calendar invitation is attached, so this lesson can sit in your own calendar too."),
      divider(),
      quiet(
        "A student can move or cancel for free up to 24 hours before the start. Inside 24 hours they forfeit the lesson, and you can waive that from your schedule if you would rather they did not.",
      ),
    ]
      .filter(Boolean)
      .join("\n"),
  });

  const text = [
    heading,
    "",
    `${first}, ${booking.studentName} has booked ${booking.gigTitle} with you.`,
    "",
    ...detailLines(rows),
    ...(studentWhen ? ["", `For ${booking.studentName} that is ${studentWhen}.`] : []),
    "",
    ...(booking.lessonUrl ? [`Open the lesson room: ${booking.lessonUrl}`] : []),
    `Open your schedule: ${schedule}`,
    "",
    ...(booking.lessonUrl
      ? [
          `The lesson runs on that page. It is recorded automatically, the recording is kept for ${RECORDING_RETENTION_DAYS} days and then deleted, and only an admin can view it.`,
          "",
        ]
      : []),
    "The calendar invitation is attached, so this lesson can sit in your own calendar too.",
    "",
    "A student can move or cancel for free up to 24 hours before the start. Inside 24 hours they forfeit the lesson, and you can waive that from your schedule if you would rather they did not.",
  ].join("\n");

  return { subject: `New booking with ${booking.studentName}`, html, text };
}

/**
 * The time a rescheduled lesson used to be at, in `zone`.
 *
 * The end is reconstructed by adding the duration to the old start, which is
 * safe here in a way it is not in the slot engine: this is a fixed length of
 * elapsed time on an instant, not a wall clock reading, so a daylight saving
 * change between the two dates cannot move it.
 */
function previousWhen(previousStartsAt: string | undefined, durationMinutes: number, zone: string) {
  if (!previousStartsAt) return null;
  const start = new Date(previousStartsAt);
  const end = new Date(start.getTime() + durationMinutes * 60_000);
  return whenLabel(start, end, zone);
}

/**
 * The student's receipt and the teacher's notice, in one call.
 *
 * NEVER throws and never rejects. Three things in here can fail: a malformed
 * ISO instant reaching Date, an unknown time zone reaching Intl, and Resend
 * itself. The first two are caught here, the third is already swallowed by
 * sendEmail, and a caller running inside `after()` has nobody to report to
 * anyway because the response has gone.
 *
 * Do NOT read `ok` as proof that anything was delivered. With no
 * RESEND_API_KEY sendEmail returns `{ ok: true, skipped: true }` having only
 * printed the body to the console, so a receipt-sent flag written on `ok`
 * would be a lie on every keyless install. Check `"skipped" in result` where
 * that distinction matters. The attachment is not printed at all on that
 * path, so the console cannot be used to check the invitation.
 */
export async function sendBookingNotifications(input: {
  kind: BookingEmailKind;
  booking: BookingNotification;
  /** ISO UTC, on a reschedule only. */
  previousStartsAt?: string;
  /** On a cancellation: what the reader is owed, already formatted. */
  refundMessage?: string;
}): Promise<{ student: SendResult; teacher: SendResult }> {
  const { booking, kind } = input;

  try {
    const studentMail = composeForStudent(input);
    const teacherMail = composeForTeacher(input);

    /* Two sends rather than one batch call. Resend's batch API drops
       attachments outright, and a receipt without its invitation is half a
       receipt. They run in parallel because neither depends on the other, and
       sendEmail resolves rather than rejects, so one bad address cannot take
       the other message down with it. */
    const [student, teacher] = await Promise.all([
      sendEmail({
        to: booking.studentEmail,
        subject: studentMail.subject,
        html: studentMail.html,
        text: studentMail.text,
        attachments: [
          icsAttachment({
            booking,
            kind,
            attendeeName: booking.studentName,
            attendeeEmail: booking.studentEmail,
          }),
        ],
      }),
      sendEmail({
        to: booking.teacherEmail,
        subject: teacherMail.subject,
        html: teacherMail.html,
        text: teacherMail.text,
        attachments: [
          icsAttachment({
            booking,
            kind,
            attendeeName: booking.teacherName,
            attendeeEmail: booking.teacherEmail,
          }),
        ],
      }),
    ]);

    return { student, teacher };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Booking email failed";
    console.error(
      `[email] the ${kind} notices for ${booking.reference} could not be built: ${message}`,
    );
    return { student: { ok: false, error: message }, teacher: { ok: false, error: message } };
  }
}

/* ────────────────────────────────────────────────────────────────────────────
   Order session scheduled (S11)

   `scheduleOrderSessionAction` (`src/lib/admin-scheduling-actions.ts`) is the
   only caller: an admin has just picked a teacher and a time against a paid
   order's own purchased hours. One function, one call site, following the
   one-function-per-flow convention every other template above already
   holds to - no separate template file. Like `sendBookingNotifications`,
   this never throws: the caller schedules it after its own transaction has
   already committed, so a mail failure here must not read back as a failed
   schedule.
   ──────────────────────────────────────────────────────────────────────────── */

export async function sendOrderSessionScheduledEmails(input: {
  reference: string;
  courseName: string;
  hours: number;
  /** UTC instant. Rendered in `timezone` for both readers - there is one
      lesson, not a student clock and a teacher clock, and this session's
      admin-arranged model has no second party's zone to also show. */
  startsAt: Date;
  timezone: string;
  studentName: string;
  studentEmail: string;
  teacherName: string;
  teacherEmail: string;
}): Promise<{ student: SendResult; teacher: SendResult }> {
  try {
    const orderUrl = `${siteUrl()}/account/orders/${input.reference}`;
    const dateLabel = input.startsAt.toLocaleDateString("en-NZ", {
      weekday: "long",
      day: "numeric",
      month: "long",
      timeZone: isValidTimezone(input.timezone) ? input.timezone : "UTC",
    });
    const zone = isValidTimezone(input.timezone) ? input.timezone : "UTC";
    const whenLine = `${dateLabel} at ${zonedTimeLabel(input.startsAt, zone)} (${timezoneLabel(zone)}, ${formatUtcOffset(zone, input.startsAt)})`;
    const hoursLabel = `${input.hours} hour${input.hours === 1 ? "" : "s"}`;

    const studentHtml = layout({
      heading: "Your lesson is scheduled",
      body: [
        paragraph(
          `Hi ${escapeHtml(firstName(input.studentName))}, a time has been set for your ${escapeHtml(input.courseName)} lesson.`,
        ),
        paragraph(
          `<strong>${escapeHtml(whenLine)}</strong>, with ${escapeHtml(input.teacherName)}, for ${hoursLabel}.`,
        ),
        button(orderUrl, "View your order"),
        divider(),
        quiet("The lesson link will appear on your order page closer to the time."),
      ].join("\n"),
      reason: "You are receiving this because a lesson was scheduled on your order.",
    });
    const studentText = [
      "Your lesson is scheduled",
      "",
      `Hi ${firstName(input.studentName)}, a time has been set for your ${input.courseName} lesson.`,
      `${whenLine}, with ${input.teacherName}, for ${hoursLabel}.`,
      "",
      `View your order: ${orderUrl}`,
      "",
      "The lesson link will appear on your order page closer to the time.",
    ].join("\n");

    const teacherHtml = layout({
      heading: "A lesson has been scheduled for you",
      body: [
        paragraph(
          `Hi ${escapeHtml(firstName(input.teacherName))}, you have been assigned a ${escapeHtml(input.courseName)} lesson.`,
        ),
        paragraph(
          `<strong>${escapeHtml(whenLine)}</strong>, with ${escapeHtml(input.studentName)}, for ${hoursLabel}.`,
        ),
        divider(),
        quiet("This was scheduled by an admin from your declared availability."),
      ].join("\n"),
      reason: "You are receiving this because a lesson was scheduled against your calendar.",
    });
    const teacherText = [
      "A lesson has been scheduled for you",
      "",
      `Hi ${firstName(input.teacherName)}, you have been assigned a ${input.courseName} lesson.`,
      `${whenLine}, with ${input.studentName}, for ${hoursLabel}.`,
      "",
      "This was scheduled by an admin from your declared availability.",
    ].join("\n");

    const [student, teacher] = await Promise.all([
      sendEmail({
        to: input.studentEmail,
        subject: `Your ${input.courseName} lesson is scheduled`,
        html: studentHtml,
        text: studentText,
      }),
      sendEmail({
        to: input.teacherEmail,
        subject: `New lesson scheduled: ${input.courseName}`,
        html: teacherHtml,
        text: teacherText,
      }),
    ]);

    return { student, teacher };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Order session email failed";
    console.error(
      `[email] the order-session-scheduled notice for ${input.reference} could not be built: ${message}`,
    );
    return { student: { ok: false, error: message }, teacher: { ok: false, error: message } };
  }
}
