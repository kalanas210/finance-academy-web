import "server-only";

import { eq } from "drizzle-orm";

import { audit } from "@/lib/audit";
import type { AuthUser } from "@/lib/auth";
import { chatConsentRefusal, ensureConversation, type ChatRefusal } from "@/lib/chat/access";
import { sendMessage } from "@/lib/chat/messages";
import { describeMatches, screenMessage } from "@/lib/content-filter";
import { dbConfigured, requireDb } from "@/lib/db";
import { customRequests, teacherProfiles } from "@/lib/db/schema";
import { currencyFor, formatMinor, MAX_AMOUNT_MINOR, toMinor } from "@/lib/money";
import type { RegionId } from "@/lib/regions";
import { isUuid, publicProfile } from "@/lib/teacher-queries";

/**
 * "Request a custom plan": the student's half of the offer flow.
 *
 * This is one of exactly two ways a conversation can come into being, and it is
 * the only one a student can trigger deliberately. It is also the only way a
 * student who has never booked can reach a teacher at all, which is why the
 * request itself is the thing that authorises the thread: `ensureConversation`
 * is handed the request id and checks that it really belongs to this student and
 * this teacher before it will open anything. A teacher can never start one from
 * their side, so there is no route by which an adult reaches a child who has not
 * asked first.
 *
 * ── Why the request text is screened, and refused rather than stored ─────────
 *
 * Everything a student types here is rendered to the teacher on the request
 * card in the thread. That card is not a message, so the soft-block rule in
 * `sendMessage` never sees it, and a phone number typed into "what I want to
 * work on" would reach the teacher untouched. Screening it here closes that
 * hole, and this one place refuses rather than storing-and-hiding: a custom
 * request the teacher cannot read is not a request, it is a dead thread. The
 * student is told what was spotted and can send the same request without it.
 */

/* Caps. Generous enough that nobody writing in good faith meets one, small
   enough that the column is not a place to paste a book. */
const MAX_SUBJECT = 120;
const MAX_GOALS = 1_500;
const MAX_SCHEDULE = 500;

/** More than two a day is not a tutoring rhythm, it is a typo. */
const MAX_SESSIONS_PER_WEEK = 14;

export type CreateCustomRequestInput = {
  user: Pick<AuthUser, "id" | "name" | "isAdmin" | "status" | "consentStatus">;
  teacherProfileId: string;
  subject: string;
  goals?: string | null;
  preferredSchedule?: string | null;
  sessionsPerWeek?: number | null;
  /** Major units, as the student typed them. Optional. */
  budgetMajor?: number | null;
  /** Resolved once by `getRegion()` on the STUDENT's own request. */
  region: RegionId;
};

export type CreateCustomRequestResult =
  | { ok: true; requestId: string; conversationId: string }
  | { ok: false; refusal: ChatRefusal; fieldErrors?: Record<string, string> };

function refuse(
  error: ChatRefusal["error"],
  message: string,
  httpStatus: number,
  fieldErrors?: Record<string, string>,
): CreateCustomRequestResult {
  return {
    ok: false,
    refusal: { error, message, httpStatus },
    ...(fieldErrors ? { fieldErrors } : {}),
  };
}

/** Trimmed, capped, and null rather than an empty string. */
function text(value: string | null | undefined, max: number): string | null {
  const trimmed = (value ?? "").trim().slice(0, max);
  return trimmed || null;
}

export async function createCustomRequest(
  input: CreateCustomRequestInput,
): Promise<CreateCustomRequestResult> {
  /* The age gate, first and in the same words as everywhere else. A 13 to 15
     account without approved parental consent cannot send a message, cannot
     accept an offer, and cannot submit one of these either. */
  const consent = chatConsentRefusal(input.user);
  if (consent) return { ok: false, refusal: consent };

  if (!dbConfigured()) {
    return refuse(
      "database_unavailable",
      "We could not send your request just now. Please try again in a few minutes.",
      503,
    );
  }

  if (!isUuid(input.teacherProfileId)) {
    return refuse("no_relationship", "That teacher could not be found.", 404);
  }

  const subject = text(input.subject, MAX_SUBJECT);
  if (!subject) {
    return refuse("bad_request", "Please say which subject you need help with.", 400, {
      subject: "Please say which subject you need help with.",
    });
  }

  const goals = text(input.goals, MAX_GOALS);
  const preferredSchedule = text(input.preferredSchedule, MAX_SCHEDULE);

  let sessionsPerWeek: number | null = null;
  if (input.sessionsPerWeek != null && Number.isFinite(input.sessionsPerWeek)) {
    const rounded = Math.trunc(input.sessionsPerWeek);
    if (rounded < 1 || rounded > MAX_SESSIONS_PER_WEEK) {
      return refuse("bad_request", "Please check how many sessions a week you want.", 400, {
        sessionsPerWeek: `Choose between 1 and ${MAX_SESSIONS_PER_WEEK} sessions a week.`,
      });
    }
    sessionsPerWeek = rounded;
  }

  /*
   * The currency is stamped whether or not there is an amount.
   *
   * `budget_currency` is nullable and independent of `budget_minor`, so a
   * currency with no amount is legal and means "this student is shopping in
   * NZD". That is exactly what the offer composer needs: a teacher cannot
   * resolve the student's region from their own request, so this column is how
   * the student's region travels to the price the teacher types. Nothing here
   * converts, ever.
   */
  const budgetCurrency = currencyFor(input.region);
  let budgetMinor: number | null = null;

  if (input.budgetMajor != null && Number.isFinite(input.budgetMajor)) {
    if (input.budgetMajor < 0) {
      return refuse("bad_request", "Please check the budget you entered.", 400, {
        budget: "A budget cannot be negative.",
      });
    }
    try {
      budgetMinor = toMinor(input.budgetMajor);
    } catch {
      /* toMinor throws above int4 max, which one extra digit on a rupee figure
         reaches easily. Better here than inside a payment handler later. */
      return refuse("bad_request", "Please check the budget you entered.", 400, {
        budget: `That budget is larger than we can record. The most is ${formatMinor(MAX_AMOUNT_MINOR, budgetCurrency)}.`,
      });
    }
  }

  /*
   * See the header note. The teacher reads every one of these fields on the
   * request card, so they are screened before they are stored.
   *
   * Screened one field at a time rather than as one joined blob, because the
   * field error has to land on the field that actually matched. A student who
   * put a phone number in "when I am usually free" and read "please take the
   * contact details out" underneath the goals box, with the schedule box saying
   * nothing, is being asked to fix something they can see is fine. A screen
   * reader gets it worse: `Field` wires `aria-describedby` per field, so the
   * announcement would land on the wrong control entirely.
   */
  const fields: { key: string; value: string | null }[] = [
    { key: "subject", value: subject },
    { key: "goals", value: goals },
    { key: "preferredSchedule", value: preferredSchedule },
  ];

  const flagged = fields
    .map((field) => ({ key: field.key, result: screenMessage(field.value ?? "") }))
    .filter((field) => field.result.blocked);

  if (flagged.length > 0) {
    const matches = [...new Set(flagged.flatMap((field) => field.result.matches))];
    const fieldErrors: Record<string, string> = {};
    for (const field of flagged) {
      fieldErrors[field.key] = `Please take ${describeMatches(field.result.matches)} out of this and send it again.`;
    }

    /* Written for a request rather than reusing `BLOCKED_MESSAGE_NOTICE`
       verbatim: that sentence says "this message was not sent", and a student
       reading it under a form that is plainly not a message is being told about
       something they did not do. The promise underneath is the same one. */
    return refuse(
      "bad_request",
      `We spotted ${describeMatches(matches)} in your request, so it has not been sent. Contact details and links to other apps stay on Lemon Learning, and everything about your lessons lives here in the chat and on your bookings page.`,
      400,
      fieldErrors,
    );
  }

  const db = requireDb();

  /*
   * The teacher has to be one a student may see.
   *
   * Resolved by slug through `publicProfile` rather than by re-testing
   * `status = 'approved' and is_live` here, because `publiclyVisible` in
   * `src/lib/teacher-queries.ts` is the only definition of that and a second
   * copy would be one more thing to keep in step. The extra read costs one
   * indexed lookup and buys us not owning the rule.
   */
  const [profile] = await db
    .select({ slug: teacherProfiles.slug, displayName: teacherProfiles.displayName })
    .from(teacherProfiles)
    .where(eq(teacherProfiles.id, input.teacherProfileId))
    .limit(1);

  if (!profile || !(await publicProfile(profile.slug))) {
    return refuse("no_relationship", "That teacher is not taking requests right now.", 404);
  }

  const [request] = await db
    .insert(customRequests)
    .values({
      studentId: input.user.id,
      teacherProfileId: input.teacherProfileId,
      subject,
      goals,
      preferredSchedule,
      sessionsPerWeek,
      budgetMinor,
      budgetCurrency,
      status: "open",
    })
    .returning({ id: customRequests.id });

  const opened = await ensureConversation({
    user: input.user,
    teacherProfileId: input.teacherProfileId,
    source: "custom_request",
    customRequestId: request.id,
  });

  if (!opened.ok) {
    /*
     * The request is removed rather than left behind.
     *
     * It is only a minute old, nobody has seen it, and a `custom_requests` row
     * with no conversation is a request the teacher can never be shown and the
     * student can never withdraw. Deleting it is the honest undo; the refusal
     * the student reads is the one `ensureConversation` decided on.
     */
    await db.delete(customRequests).where(eq(customRequests.id, request.id));
    return { ok: false, refusal: opened.refusal };
  }

  /*
   * The opening message.
   *
   * Written through `sendMessage`, which is the one write path for a message,
   * so it is filtered, notified and counted exactly like anything else the
   * student types. Its failure is not fatal: the request card in the thread
   * already carries every field, so a thread that opens without this line is
   * complete, just less conversational.
   */
  const summary = openingMessage({
    teacherName: profile.displayName,
    subject,
    goals,
    preferredSchedule,
    sessionsPerWeek,
    budgetLabel: budgetMinor == null ? null : formatMinor(budgetMinor, budgetCurrency),
  });

  try {
    await sendMessage({
      conversationId: opened.conversationId,
      user: input.user,
      body: summary,
    });
  } catch (error) {
    console.error(`[custom-request] the opening message failed for ${request.id}:`, error);
  }

  await audit({
    actorId: input.user.id,
    action: "custom_request.created",
    entityType: "custom_request",
    entityId: request.id,
    detail: {
      teacherProfileId: input.teacherProfileId,
      conversationId: opened.conversationId,
      sessionsPerWeek,
      budgetMinor,
      budgetCurrency,
    },
  });

  return { ok: true, requestId: request.id, conversationId: opened.conversationId };
}

/**
 * The request, written the way the student would have written it themselves.
 *
 * First person, because it is posted under their name and appears in the thread
 * as their message. No em dashes, matching the rest of the site's copy.
 */
function openingMessage(input: {
  teacherName: string;
  subject: string;
  goals: string | null;
  preferredSchedule: string | null;
  sessionsPerWeek: number | null;
  budgetLabel: string | null;
}): string {
  const lines = [
    `Hello ${input.teacherName}, I am looking for a custom plan for ${input.subject}.`,
  ];

  if (input.goals) lines.push(`What I want to work on: ${input.goals}`);
  if (input.preferredSchedule) lines.push(`When I am usually free: ${input.preferredSchedule}`);
  if (input.sessionsPerWeek) {
    lines.push(
      input.sessionsPerWeek === 1
        ? "I am hoping for about one session a week."
        : `I am hoping for about ${input.sessionsPerWeek} sessions a week.`,
    );
  }
  if (input.budgetLabel) lines.push(`Budget I had in mind: ${input.budgetLabel}.`);

  lines.push("Let me know what you would suggest.");

  return lines.join("\n\n");
}
