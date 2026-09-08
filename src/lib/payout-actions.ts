"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/admin-session";
import { requireUser } from "@/lib/session";
import {
  cancelPayoutBatch,
  createWeeklyPayoutBatches,
  markPayoutBatchPaid,
  updatePayoutDetails,
  type CreatedPayoutBatch,
  type PayoutSkip,
} from "@/lib/payouts";
import { profileForUser } from "@/lib/teacher-queries";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * Everything that writes a payout-related row.
 *
 * The same split `teacher-actions.ts` already keeps runs here: a teacher's own
 * write (their payout details) and an admin's decisions about a batch (build,
 * mark paid, cancel) share a file because they are one small domain, exactly
 * how `teacher-actions.ts` holds both `saveTeacherProfileAction` and
 * `decideApplicationAction`. Every rule about what a batch may contain, who
 * gets skipped and what an amount actually adds up to lives in
 * `src/lib/payouts.ts`; this file reads a form, checks who is asking, and
 * hands over.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function field(form: FormData, name: string, max = 200) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Blank clears the column. Anything else is trimmed and length-capped. */
function nullable(form: FormData, name: string, max: number): string | null {
  const value = field(form, name, max);
  return value || null;
}

/* ────────────────────────────────────────────────────────────────────────────
   A teacher's own payout details
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Saves the bank or Wise details a payout batch needs to pay this teacher.
 *
 * Nothing here is required to submit. A teacher filling this in one field at a
 * time (the account number today, the SWIFT/BIC once they find it) should be
 * able to save what they have; `hasPayoutDetails` in `src/lib/payouts.ts` is
 * the one place "is this enough" is decided, and it is asked again, per
 * currency, the moment a batch is actually built. Refusing to save here would
 * just mean the teacher retypes everything once, somewhere else, to get past a
 * validation this file does not need to repeat.
 *
 * The SWIFT/BIC is upper-cased and stripped of spaces, because that is how a
 * bank actually prints one and how Wise's own batch upload expects it, and a
 * teacher pasting it from a PDF statement almost always brings both along.
 */
export async function savePayoutDetailsAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const user = await requireUser("/teacher/earnings");
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") {
    return { error: "Your payout details open up once your application is approved." };
  }

  const accountName = nullable(form, "payoutAccountName", 120);
  const bankName = nullable(form, "payoutBankName", 120);
  const branch = nullable(form, "payoutBranch", 120);
  const accountNumber = nullable(form, "payoutAccountNumber", 60);
  const swiftRaw = field(form, "payoutSwiftBic", 20).toUpperCase().replace(/\s+/g, "");
  const swiftBic = swiftRaw || null;
  const emailRaw = field(form, "payoutEmail", 200);

  const fieldErrors: Record<string, string> = {};
  if (emailRaw && !EMAIL_RE.test(emailRaw)) {
    fieldErrors.payoutEmail = "Please enter a valid email address, or leave this blank.";
  }
  if (swiftBic && !/^[A-Z0-9]{8,11}$/.test(swiftBic)) {
    fieldErrors.payoutSwiftBic = "A SWIFT/BIC code is 8 or 11 letters and numbers, no spaces.";
  }
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  await updatePayoutDetails(profile.id, {
    payoutAccountName: accountName,
    payoutBankName: bankName,
    payoutBranch: branch,
    payoutAccountNumber: accountNumber,
    payoutSwiftBic: swiftBic,
    payoutEmail: emailRaw || null,
  });

  revalidatePath("/teacher/earnings");
  return { ok: "Your payout details are saved." };
}

/* ────────────────────────────────────────────────────────────────────────────
   Admin: building and closing out batches
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * The richer state a batch build needs.
 *
 * `ActionState`'s plain `ok`/`error` strings are not enough here: the whole
 * point of this screen is naming exactly which teachers were skipped and why,
 * which is structured data (a currency, an amount, a reason), not a sentence.
 * `lesson-actions.ts` and `auth-actions.ts` already set the precedent that a
 * genuinely different shape gets its own type rather than being squeezed into
 * the shared one.
 */
export type BuildBatchState = {
  error?: string;
  ok?: string;
  batches?: CreatedPayoutBatch[];
  skipped?: PayoutSkip[];
};

export async function createWeeklyBatchAction(
  _prev: BuildBatchState,
  _form: FormData,
): Promise<BuildBatchState> {
  const admin = await requireAdmin("/admin/payouts");

  const { batches, skipped } = await createWeeklyPayoutBatches({ actorId: admin.id });

  revalidatePath("/admin/payouts");
  revalidatePath("/admin");

  if (batches.length === 0 && skipped.length === 0) {
    return {
      ok: "There was nothing eligible to pay out. Every booking already sits inside its 7 day dispute window, is already in a batch, or has no real payment behind it.",
    };
  }

  const teacherCount = batches.reduce((sum, batch) => sum + batch.teacherCount, 0);
  const currencyList = batches.map((batch) => batch.currency).join(", ");

  const batchWord = batches.length === 1 ? "1 batch" : `${batches.length} batches`;
  const teacherWord = teacherCount === 1 ? "1 teacher" : `${teacherCount} teachers`;

  return {
    ok:
      batches.length === 0
        ? "No batch could be created; see who was skipped below."
        : `Created ${batchWord} (${currencyList}) covering ${teacherWord}.`,
    batches,
    skipped,
  };
}

function batchActionError(error: string | undefined): string {
  if (error === "not_found") return "That batch no longer exists.";
  if (error === "already_paid") return "That batch has already been marked paid.";
  if (error === "cancelled") return "That batch was cancelled, so it cannot be marked paid.";
  return "That did not go through. Please try again.";
}

/**
 * Marks a batch paid.
 *
 * The money itself moves outside this codebase, through whichever route the
 * batch's own CSV was built for (a Wise Business upload, or a bank's own
 * transfer form): this button is the record that it was done, not the thing
 * that does it. `markPayoutBatchPaid` in `src/lib/payouts.ts` is what writes
 * the audit row and what a teacher's payout history reads from, so pressing
 * this is what turns their batch row from "exported" to "paid" on their own
 * earnings page.
 */
export async function markPayoutBatchPaidAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin("/admin/payouts");
  const batchId = field(form, "batchId", 40);
  if (!batchId) return { error: "That batch could not be identified." };

  const result = await markPayoutBatchPaid({ batchId, actorId: admin.id });

  revalidatePath("/admin/payouts");
  revalidatePath(`/admin/payouts/${batchId}`);

  if (!result.ok) return { error: batchActionError(result.error) };
  return { ok: "Marked paid. It now shows as paid on every teacher's own earnings page." };
}

/**
 * Cancels a batch that has not been paid yet, releasing its rows back to the
 * eligible pool so the next weekly build picks them up again.
 */
export async function cancelPayoutBatchAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin("/admin/payouts");
  const batchId = field(form, "batchId", 40);
  if (!batchId) return { error: "That batch could not be identified." };

  const result = await cancelPayoutBatch({ batchId, actorId: admin.id });

  revalidatePath("/admin/payouts");
  revalidatePath(`/admin/payouts/${batchId}`);

  if (!result.ok) return { error: batchActionError(result.error) };
  return { ok: "Batch cancelled. Its rows are back in the pool for the next batch." };
}
