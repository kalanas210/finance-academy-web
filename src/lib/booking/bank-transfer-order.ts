import "server-only";

import { and, eq } from "drizzle-orm";

import type { AuthUser } from "@/lib/auth";
import { courseForCheckout } from "@/lib/courses-queries";
import { dbConfigured, requireDb, type DbOrTx } from "@/lib/db";
import { bankTransferSlips, orders } from "@/lib/db/schema";
import { currencyFor, gigPrices, priceFor, splitCommission, toMinor } from "@/lib/money";
import { getRegion } from "@/lib/region-server";
import type { Currency, RegionId } from "@/lib/regions";
import { bookingReference } from "@/lib/booking/reference";
import { HOURS_STEP, MAX_HOURS, MIN_HOURS } from "@/lib/booking/order-checkout";
import { canBook, isRestricted, isSuspended } from "@/lib/session";
import { remove } from "@/lib/storage";

/**
 * Submitting a bank-transfer slip: either against a brand new order (a
 * student who chose "Bank transfer" instead of "Card" at checkout) or a
 * re-upload against an order an admin has already rejected once.
 *
 * `startOrderCheckout` (`booking/order-checkout.ts`) is deliberately left at
 * zero diff. Everything this function needs from it that is not already a
 * public export - `validHours`, the reference-mint-with-collision-retry, and
 * the price computation itself - is duplicated below rather than imported,
 * at the cost of about thirty lines this file owns twice, because provably
 * zero diff on the Stripe checkout path is worth more than DRYing out a
 * function neither file can safely share without exporting private
 * internals `startOrderCheckout` has no other reason to expose. `MIN_HOURS`/
 * `MAX_HOURS`/`HOURS_STEP` ARE imported, because those three are already
 * public exports and duplicating a magic number is strictly worse than
 * importing it.
 *
 * No `payments` row is ever written here, on submit or on the admin's later
 * approval (see `bank-transfer-actions.ts`). `orders.status` alone is the
 * payment record for this path: a bank transfer never moves through Stripe,
 * so there is no PaymentIntent, no webhook and nothing for the existing
 * `payments` table (or the refund-queue query that reads it) to reconcile
 * against. Do not "fix" this later by inserting one to match the Stripe
 * path; the payout and refund-queue code was never written to expect a
 * `payments` row with no provider charge behind it.
 */

/* A finite number, in [MIN_HOURS, MAX_HOURS], landing on a half-hour step.
   Byte-for-byte the same check `order-checkout.ts` keeps private to itself. */
function validHours(hours: number): boolean {
  if (!Number.isFinite(hours)) return false;
  if (hours < MIN_HOURS || hours > MAX_HOURS) return false;
  const steps = hours / HOURS_STEP;
  return Math.abs(steps - Math.round(steps)) < 1e-6;
}

/* postgres.js puts the SQLSTATE on the error object. 23505 is unique_violation.
   Duplicated rather than shared, the same precedent `order-checkout.ts`'s own
   comment on this exact three-line check already follows. */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

const COMMENT_MAX_LENGTH = 2000;

export type SubmitBankTransferSlipInput = {
  user: Pick<AuthUser, "id" | "status" | "consentStatus">;
  target:
    | { kind: "new"; courseId: string; hours: number; comment?: string }
    | { kind: "reupload"; orderId: string };
  slip: {
    storagePath: string;
    originalFilename: string;
    contentType: string;
    byteSize: number;
  };
};

export type BankTransferOrderErrorCode =
  | "consent_required"
  | "account_suspended"
  | "course_unavailable"
  | "invalid_hours"
  | "price_unavailable"
  | "order_not_found"
  | "not_reuploadable"
  | "database_unavailable";

export type SubmitBankTransferSlipResult =
  | { ok: true; reference: string }
  | { ok: false; error: BankTransferOrderErrorCode; message: string; httpStatus: number };

function refuse(
  error: BankTransferOrderErrorCode,
  message: string,
  httpStatus: number,
): SubmitBankTransferSlipResult {
  return { ok: false, error, message, httpStatus };
}

function slipValues(slip: SubmitBankTransferSlipInput["slip"], orderId: string) {
  return {
    orderId,
    storagePath: slip.storagePath,
    originalFilename: slip.originalFilename.slice(0, 200),
    contentType: slip.contentType,
    byteSize: slip.byteSize,
    reviewStatus: "pending" as const,
    reviewNotes: null,
    reviewedBy: null,
    reviewedAt: null,
  };
}

/** Upserts the slip row against the unique index on `order_id`, inside a
    caller-supplied transaction, and hands back the storage path it just
    displaced (if any) so the caller can clean up the old file after commit.
    Read-then-write here is advisory only, exactly like
    `api/teacher/documents/route.ts`'s own comment on the same shape:
    correctness comes from the unique index, not from this read. */
async function upsertSlip(
  tx: DbOrTx,
  orderId: string,
  slip: SubmitBankTransferSlipInput["slip"],
): Promise<{ previousStoragePath: string | null }> {
  const [previous] = await tx
    .select({ storagePath: bankTransferSlips.storagePath })
    .from(bankTransferSlips)
    .where(eq(bankTransferSlips.orderId, orderId))
    .limit(1);

  const values = slipValues(slip, orderId);

  await tx
    .insert(bankTransferSlips)
    .values(values)
    .onConflictDoUpdate({ target: [bankTransferSlips.orderId], set: values });

  return { previousStoragePath: previous?.storagePath ?? null };
}

async function insertNewOrderAndSlip(input: {
  reference: string;
  studentId: string;
  courseId: string;
  hours: number;
  comment: string | null;
  region: RegionId;
  currency: Currency;
  amountMinor: number;
  commissionMinor: number;
  slip: SubmitBankTransferSlipInput["slip"];
}): Promise<{ orderId: string; previousStoragePath: string | null }> {
  return requireDb().transaction(async (tx) => {
    const [row] = await tx
      .insert(orders)
      .values({
        reference: input.reference,
        studentId: input.studentId,
        courseId: input.courseId,
        hoursPurchased: input.hours,
        comment: input.comment,
        region: input.region,
        currency: input.currency,
        amountMinor: input.amountMinor,
        commissionMinor: input.commissionMinor,
        paymentMethod: "bank_transfer",
        status: "pending_slip_review",
      })
      .returning({ id: orders.id });

    const { previousStoragePath } = await upsertSlip(tx, row.id, input.slip);
    return { orderId: row.id, previousStoragePath };
  });
}

async function submitNew(
  user: SubmitBankTransferSlipInput["user"],
  target: { kind: "new"; courseId: string; hours: number; comment?: string },
  slip: SubmitBankTransferSlipInput["slip"],
): Promise<SubmitBankTransferSlipResult> {
  const course = await courseForCheckout(target.courseId);
  if (!course) {
    return refuse(
      "course_unavailable",
      "That course is not available to buy right now. It may have been retired.",
      404,
    );
  }

  if (!validHours(target.hours)) {
    return refuse(
      "invalid_hours",
      `Please choose between ${MIN_HOURS} and ${MAX_HOURS} hours, in half-hour steps.`,
      400,
    );
  }

  const region = await getRegion();
  const currency = currencyFor(region);

  let amountMinor: number;
  try {
    amountMinor = toMinor(priceFor(region, gigPrices(course)) * target.hours);
  } catch (error) {
    console.error(
      `[bank-transfer-order] course ${course.id} has an unusable ${currency} price for region ${region}:`,
      error,
    );
    return refuse(
      "price_unavailable",
      "This course does not have a usable price for your region yet. Please try another region, or contact us and we will sort it out.",
      409,
    );
  }

  const { commissionMinor } = splitCommission(amountMinor);
  const comment = target.comment?.trim().slice(0, COMMENT_MAX_LENGTH) || null;

  let reference = bookingReference();
  let result: { orderId: string; previousStoragePath: string | null };
  try {
    result = await insertNewOrderAndSlip({
      reference,
      studentId: user.id,
      courseId: course.id,
      hours: target.hours,
      comment,
      region,
      currency,
      amountMinor,
      commissionMinor,
      slip,
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    reference = bookingReference();
    result = await insertNewOrderAndSlip({
      reference,
      studentId: user.id,
      courseId: course.id,
      hours: target.hours,
      comment,
      region,
      currency,
      amountMinor,
      commissionMinor,
      slip,
    });
  }

  /* Best effort, after commit. A brand new order cannot really have a
     previous slip, but going through the same upsert path as a re-upload
     means there is only one code path to trust. */
  if (result.previousStoragePath && result.previousStoragePath !== slip.storagePath) {
    await remove("private", result.previousStoragePath);
  }

  return { ok: true, reference };
}

async function submitReupload(
  user: SubmitBankTransferSlipInput["user"],
  target: { kind: "reupload"; orderId: string },
  slip: SubmitBankTransferSlipInput["slip"],
): Promise<SubmitBankTransferSlipResult> {
  const db = requireDb();

  const [existing] = await db.select().from(orders).where(eq(orders.id, target.orderId)).limit(1);

  /* Same discipline as `orderByReference`: "not yours" and "does not exist"
     answer identically, because an order id is not meant to be guessable but
     should not confirm anything about somebody else's account either way. */
  if (!existing || existing.studentId !== user.id) {
    return refuse("order_not_found", "That order could not be found.", 404);
  }

  if (existing.paymentMethod !== "bank_transfer" || existing.status !== "slip_rejected") {
    return refuse(
      "not_reuploadable",
      "This order is not waiting on a new slip right now.",
      409,
    );
  }

  const outcome = await db.transaction(async (tx) => {
    /* Guarded on the status just read, and the result is inspected - the
       same discipline `reports.ts`'s transitions hold themselves to. Two
       tabs re-uploading against the same rejected order at once must not
       both succeed. */
    const moved = await tx
      .update(orders)
      .set({ status: "pending_slip_review" })
      .where(and(eq(orders.id, existing.id), eq(orders.status, "slip_rejected")))
      .returning({ id: orders.id });

    if (moved.length === 0) return null;

    return upsertSlip(tx, existing.id, slip);
  });

  if (!outcome) {
    return refuse(
      "not_reuploadable",
      "This order just changed status. Please refresh the page and try again.",
      409,
    );
  }

  if (outcome.previousStoragePath && outcome.previousStoragePath !== slip.storagePath) {
    await remove("private", outcome.previousStoragePath);
  }

  return { ok: true, reference: existing.reference };
}

export async function submitBankTransferSlip(
  input: SubmitBankTransferSlipInput,
): Promise<SubmitBankTransferSlipResult> {
  if (!dbConfigured()) {
    return refuse(
      "database_unavailable",
      "Checkout is temporarily unavailable. Please try again in a few minutes.",
      503,
    );
  }

  /* The consent gate, server side. Byte-for-byte the same three-way split
     and wording `startOrderCheckout` uses, so a student is never told two
     different things about the same account depending on which payment
     method they picked. */
  if (isSuspended(input.user)) {
    return refuse(
      "account_suspended",
      "This account is suspended, so buying a course is closed. Please get in touch and we will look into it with you.",
      403,
    );
  }
  if (isRestricted(input.user)) {
    return refuse(
      "consent_required",
      "A parent or guardian needs to approve your account before you can buy a course. We have emailed them a consent link, and you can send it again from your account page.",
      403,
    );
  }
  if (!canBook(input.user)) {
    return refuse(
      "consent_required",
      "Your consent details are not recorded, so buying a course stays switched off. Please get in touch and we will sort it out with you.",
      403,
    );
  }

  return input.target.kind === "new"
    ? submitNew(input.user, input.target, input.slip)
    : submitReupload(input.user, input.target, input.slip);
}
