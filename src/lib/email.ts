import "server-only";
import { Resend, type Attachment } from "resend";
import {
  formatUtcOffset,
  isValidTimezone,
  timezoneLabel,
  zonedTimeLabel,
} from "@/lib/booking/timezones";
import { site } from "@/lib/site";

/**
 * Transactional email.
 *
 * Resend is optional, exactly like Stripe. With no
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
      paragraph("Because they are under 16, we need your approval before they can use it. We are asking you to agree to two things:"),
      `<ul style="margin:0 0 14px 0;padding-left:20px;font-size:15px;line-height:1.7;color:${INK};">
        <li>Your child holding a student account with us.</li>
        <li>The information we collect to run it: their name, email, date of birth and lesson history.</li>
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
   Order session scheduled (S11)

   `scheduleOrderSessionAction` (`src/lib/admin-scheduling-actions.ts`) is the
   only caller: an admin has just picked a teacher and a time against a paid
   order's own purchased hours. One function, one call site, following the
   one-function-per-flow convention every other template above already
   holds to - no separate template file (S12 retired the gig/booking
   flow's own `sendBookingNotifications` template, once its only caller,
   `fulfilPayment`, retired with it). Like that template did, this
   never throws: the caller schedules it after its own transaction has
   already committed, so a mail failure here must not read back as a failed
   schedule.
   ──────────────────────────────────────────────────────────────────────────── */

/** "Amara Silva" to "Amara", and never to an empty string. */
function firstName(name: string) {
  return name.trim().split(/\s+/)[0] || "there";
}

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
  /** S12: set once an admin has connected Google Calendar and the event was
      created with a Meet link. Null on a keyless/not-yet-connected install,
      in which case both messages fall back to the original placeholder
      sentence rather than promising a link that does not exist. */
  meetLink?: string | null;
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
        input.meetLink ? button(input.meetLink, "Join the lesson") : null,
        divider(),
        input.meetLink
          ? quiet("This link opens the lesson in Google Meet. It also appears on your order page.")
          : quiet("The lesson link will appear on your order page closer to the time."),
      ]
        .filter(Boolean)
        .join("\n"),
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
      input.meetLink
        ? `Join the lesson: ${input.meetLink}`
        : "The lesson link will appear on your order page closer to the time.",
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
        input.meetLink ? button(input.meetLink, "Join the lesson") : null,
        divider(),
        quiet("This was scheduled by an admin from your declared availability."),
        input.meetLink ? quiet("This link opens the lesson in Google Meet.") : null,
      ]
        .filter(Boolean)
        .join("\n"),
      reason: "You are receiving this because a lesson was scheduled against your calendar.",
    });
    const teacherText = [
      "A lesson has been scheduled for you",
      "",
      `Hi ${firstName(input.teacherName)}, you have been assigned a ${input.courseName} lesson.`,
      `${whenLine}, with ${input.studentName}, for ${hoursLabel}.`,
      "",
      "This was scheduled by an admin from your declared availability.",
      ...(input.meetLink ? ["", `Join the lesson: ${input.meetLink}`] : []),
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
