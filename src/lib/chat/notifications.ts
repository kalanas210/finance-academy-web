import "server-only";

import { and, eq, isNull, lt, or, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { conversations, teacherProfiles, user as userTable } from "@/lib/db/schema";
import { sendNotificationEmail, siteUrl } from "@/lib/email";

/**
 * The chat notification emails, and the throttle that stops them being spam.
 *
 * ── One email per recipient per conversation per 30 minutes ──────────────────
 *
 * A conversation is a conversation: ten messages in five minutes is normal, and
 * ten emails about them is not. `conversations.student_notified_at` and
 * `teacher_notified_at` exist for exactly this, and each one is claimed with a
 * conditional UPDATE ... RETURNING, the same mechanism S5's reminders use
 * (`src/lib/lessons/reminders.ts`). The difference is the predicate: a reminder
 * is claimed once ever, so it tests `is null`, while this is claimed once per
 * window, so it tests "null OR older than the window".
 *
 * The UPDATE is what makes it a claim rather than a write. Two sends racing
 * produce one row back and one empty result, so one email goes out and one
 * caller learns it lost, without a lock and without a read-then-write gap.
 *
 * ── Stamp first, send second ─────────────────────────────────────────────────
 *
 * The stamp is written BEFORE the email is handed to Resend, and it is kept even
 * when the send fails or is skipped. That order is deliberate and it is the same
 * reasoning S5 wrote down: a student who does not get an email is mildly let
 * down and the message is sitting in the app either way, while a student who
 * gets eight is being pestered by a system their parent is meant to trust. A
 * lost notification is the better failure.
 *
 * Keeping the stamp on a KEYLESS install matters most of all. With no
 * RESEND_API_KEY, `sendEmail` prints the body and reports success, so a
 * developer's machine would otherwise email on every single message forever.
 *
 * ── What never goes in one ───────────────────────────────────────────────────
 *
 * Never the message body. The subject says who wrote and the body says there is
 * something new; reading it means coming back to the platform, where the thread
 * is moderated, reportable and readable by an admin. That is also the last brick
 * in the soft-block wall: a blocked message sends no email at all (the caller
 * skips this module entirely), so there is no path by which a held-back phone
 * number reaches somebody's inbox.
 */

/** How long one recipient is left alone for after being told about a thread. */
export const MESSAGE_EMAIL_THROTTLE_MINUTES = 30;

export type NotifyOutcome = { sent: boolean; reason?: "throttled" | "no_recipient" | "failed" };

/** Both sides of one conversation, with everything an email needs. */
type Parties = {
  conversationId: string;
  student: { id: string; name: string; email: string };
  teacher: { userId: string; name: string; email: string };
};

async function partiesFor(conversationId: string): Promise<Parties | null> {
  const db = getDb();
  if (!db) return null;

  const [row] = await db
    .select({
      conversationId: conversations.id,
      studentId: userTable.id,
      studentName: userTable.name,
      studentEmail: userTable.email,
      teacherUserId: teacherProfiles.userId,
      /* The public display name, not the account name. It is what the student
         has seen on every page about this teacher, and a legal name arriving in
         an inbox from a name they do not recognise reads as a phishing email. */
      teacherName: teacherProfiles.displayName,
    })
    .from(conversations)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, conversations.teacherProfileId))
    .innerJoin(userTable, eq(userTable.id, conversations.studentId))
    .where(eq(conversations.id, conversationId))
    .limit(1);

  if (!row) return null;

  /* The teacher's email lives on their user row, which the query above has
     already narrowed to the student. One more read rather than a second join
     onto `user`, which would need an alias and read worse than it saves. */
  const [teacherUser] = await db
    .select({ email: userTable.email })
    .from(userTable)
    .where(eq(userTable.id, row.teacherUserId))
    .limit(1);

  if (!teacherUser) return null;

  return {
    conversationId: row.conversationId,
    student: { id: row.studentId, name: row.studentName, email: row.studentEmail },
    teacher: { userId: row.teacherUserId, name: row.teacherName, email: teacherUser.email },
  };
}

/**
 * Takes this recipient's 30-minute slot, or reports that somebody else has it.
 *
 * Returns true exactly once per recipient per conversation per window, whatever
 * else is happening in other processes.
 */
async function claimWindow(
  conversationId: string,
  recipient: "student" | "teacher",
): Promise<boolean> {
  const db = getDb();
  if (!db) return false;

  /* Both the stamp and the cutoff come from the database's clock, in one
     statement. Computing the cutoff in JavaScript and writing a JavaScript Date
     would compare two clocks that can disagree, and a few seconds of skew on a
     30 minute window is harmless right up until the day the window is shortened. */
  const now = sql`now()`;
  const cutoff = sql`now() - make_interval(mins => ${MESSAGE_EMAIL_THROTTLE_MINUTES})`;

  /* The two sides are written out rather than driven by a column picked into a
     variable. It is four more lines and it keeps each branch a plain, readable
     statement: the column being stamped and the column being tested are visibly
     the same one, which is the only thing that makes this a claim. */
  const claimed =
    recipient === "student"
      ? await db
          .update(conversations)
          .set({ studentNotifiedAt: now })
          .where(
            and(
              eq(conversations.id, conversationId),
              or(
                isNull(conversations.studentNotifiedAt),
                lt(conversations.studentNotifiedAt, cutoff),
              ),
            ),
          )
          .returning({ id: conversations.id })
      : await db
          .update(conversations)
          .set({ teacherNotifiedAt: now })
          .where(
            and(
              eq(conversations.id, conversationId),
              or(
                isNull(conversations.teacherNotifiedAt),
                lt(conversations.teacherNotifiedAt, cutoff),
              ),
            ),
          )
          .returning({ id: conversations.id });

  return claimed.length > 0;
}

/** Where this recipient reads the thread. Two portals, two paths, one thread. */
function threadHref(recipient: "student" | "teacher", conversationId: string): string {
  return recipient === "student"
    ? `${siteUrl()}/account/messages/${conversationId}`
    : `${siteUrl()}/teacher/messages/${conversationId}`;
}

/**
 * Tells one side of a conversation that there is something new to read.
 *
 * `recipient` is who is being TOLD, not who wrote. The caller knows which side
 * sent the message and passes the other one; making this function work it out
 * would mean handing it the sender and trusting it to invert, which is one more
 * place to get a safety-adjacent direction backwards.
 *
 * MUST NOT be called for a blocked message. See the note at the top of this file
 * and the checklist in `src/lib/chat/messages.ts`.
 */
export async function notifyNewMessage(input: {
  conversationId: string;
  recipient: "student" | "teacher";
}): Promise<NotifyOutcome> {
  const parties = await partiesFor(input.conversationId);
  if (!parties) return { sent: false, reason: "no_recipient" };

  const to = input.recipient === "student" ? parties.student.email : parties.teacher.email;
  const from = input.recipient === "student" ? parties.teacher.name : parties.student.name;
  if (!to) return { sent: false, reason: "no_recipient" };

  /* The recipient is resolved BEFORE the window is claimed. Claiming first and
     then finding there is nobody to write to would burn half an hour of
     somebody's notifications on an email that was never going to be sent. */
  if (!(await claimWindow(input.conversationId, input.recipient))) {
    return { sent: false, reason: "throttled" };
  }

  const result = await sendNotificationEmail({
    to,
    subject: `${from} sent you a message`,
    heading: `${from} sent you a message`,
    lines: [
      "There is a new message waiting for you on Lemon Learning.",
      "Messages stay on the platform so that everything about a lesson is in one place, and so that we can keep an eye on things.",
    ],
    action: { href: threadHref(input.recipient, input.conversationId), label: "Read the message" },
  });

  /* The stamp is kept whatever this says. A failure here is a lost email, and
     the message is in the app regardless; releasing the claim would turn one
     Resend outage into a burst of catch-up emails the moment it recovered. */
  return result.ok ? { sent: true } : { sent: false, reason: "failed" };
}

/** Which side hears about each kind of offer event, and what it says. */
const OFFER_COPY: Record<
  "sent" | "accepted" | "declined" | "expired",
  { recipient: "student" | "teacher"; subject: (other: string) => string; lines: string[] }
> = {
  sent: {
    recipient: "student",
    subject: (teacher) => `${teacher} sent you a plan`,
    lines: [
      "Your teacher has put together a plan with the sessions, the times and the total price.",
      "Have a read, and if it suits you can accept it and pay for the whole plan in one go.",
    ],
  },
  accepted: {
    recipient: "teacher",
    subject: (student) => `${student} accepted your plan`,
    lines: [
      "The plan has been paid for and the lessons are in your schedule.",
      "Each session has its own lesson room, and the joining page opens shortly before it starts.",
    ],
  },
  declined: {
    recipient: "teacher",
    subject: (student) => `${student} turned down your plan`,
    lines: [
      "The plan was not right this time. The conversation is still open, so you can talk it through and send another one.",
    ],
  },
  expired: {
    recipient: "teacher",
    subject: (student) => `Your plan for ${student} has expired`,
    lines: [
      "The plan reached its expiry date without being accepted, so it is no longer live.",
      "If it is still on the table, you can send a fresh one with new times.",
    ],
  },
};

/**
 * Tells the other side that an offer changed state.
 *
 * Shares the same 30-minute claim as the message emails, on purpose: a teacher
 * who writes two messages and then sends a plan should produce one email in that
 * half hour, not three. The thread is the place all three land anyway.
 *
 * An accepted offer is the one case that does not need its own guarantee here.
 * The payment path calls S4's `sendBookingNotifications` once per booking it
 * creates, and those are not throttled, so a student who pays for five sessions
 * still gets five confirmations with five sets of lesson details.
 */
export async function notifyOfferEvent(input: {
  conversationId: string;
  offerId: string;
  kind: "sent" | "accepted" | "declined" | "expired";
}): Promise<NotifyOutcome> {
  const parties = await partiesFor(input.conversationId);
  if (!parties) return { sent: false, reason: "no_recipient" };

  const copy = OFFER_COPY[input.kind];
  const to = copy.recipient === "student" ? parties.student.email : parties.teacher.email;
  const other = copy.recipient === "student" ? parties.teacher.name : parties.student.name;
  if (!to) return { sent: false, reason: "no_recipient" };

  if (!(await claimWindow(input.conversationId, copy.recipient))) {
    return { sent: false, reason: "throttled" };
  }

  const result = await sendNotificationEmail({
    to,
    subject: copy.subject(other),
    heading: copy.subject(other),
    lines: copy.lines,
    action: {
      href: threadHref(copy.recipient, input.conversationId),
      label: "Open the conversation",
    },
  });

  return result.ok ? { sent: true } : { sent: false, reason: "failed" };
}
