"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { requireDb } from "@/lib/db";
import { bankTransferSlips, orders } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/admin-session";
import { isUuid } from "@/lib/teacher-queries";

/**
 * The one place an admin decides a bank-transfer slip.
 *
 * A new file rather than an addition to `teacher-actions.ts`, following S8's
 * own convention of keeping every new write path in its own module. Its own
 * local `ActionState`/`field()`, deliberately not imported from
 * `teacher-actions.ts`: that type is already re-exported and reused by
 * several unrelated forms, and this file has no reason to depend on a
 * `"use server"` module it does not otherwise call into.
 */

export type ActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  ok?: string;
};

function field(form: FormData, name: string, max = 500) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

const DECISIONS = {
  approved: {
    slipStatus: "approved",
    orderStatus: "paid",
    action: "order.slip_approved",
    ok: "Marked as paid. This order now behaves exactly like a Stripe-paid one.",
  },
  rejected: {
    slipStatus: "rejected",
    orderStatus: "slip_rejected",
    action: "order.slip_rejected",
    ok: "Marked as rejected. The student can upload a new slip against this order.",
  },
} as const;

export async function decideSlipAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const orderId = field(form, "orderId", 40);
  const decision = field(form, "decision", 20);
  const reviewNotes = field(form, "reviewNotes", 2000);

  /* `Object.hasOwn` rather than a plain `DECISIONS[decision]` lookup - a form
     field named "decision" is attacker-controllable even from an authenticated
     admin's own browser devtools, and a value like "constructor" or
     "toString" resolves through the prototype chain to a truthy, unrelated
     value that would otherwise slip past a bare `!target` check. */
  if (!orderId || !isUuid(orderId) || !Object.hasOwn(DECISIONS, decision)) {
    return { error: "That is not a decision we recognise." };
  }
  const target = DECISIONS[decision as keyof typeof DECISIONS];

  /* Rejecting without a note leaves the student with nothing to act on -
     the same reasoning `decideApplicationAction` applies to "needs_info" and
     "rejected". Approving needs no note: nothing further is being asked. */
  if (decision === "rejected" && !reviewNotes) {
    return {
      fieldErrors: { reviewNotes: "Please write a note explaining what is wrong with the slip." },
    };
  }

  /*
   * Guarded on the state we READ (`review_status = 'pending'`), and the guard
   * is only worth anything because the result is inspected - exactly
   * `reports.ts`'s discipline. Two admins opening the same slip at once both
   * see `pending`; the `where` clause is what makes the loser's UPDATE match
   * zero rows, and checking `.returning()` is what stops that loser falling
   * through into the order update, the audit write and a decision nobody
   * actually made landing in the record twice.
   */
  const outcome = await db.transaction(async (tx) => {
    const moved = await tx
      .update(bankTransferSlips)
      .set({
        reviewStatus: target.slipStatus,
        reviewNotes: reviewNotes || null,
        reviewedBy: admin.id,
        reviewedAt: new Date(),
      })
      .where(and(eq(bankTransferSlips.orderId, orderId), eq(bankTransferSlips.reviewStatus, "pending")))
      .returning({ id: bankTransferSlips.id });

    if (moved.length === 0) return null;

    /* Guarded and inspected exactly like the slip update above it, not a
       blind write. Nothing in this codebase can currently move a
       bank-transfer order's status while its slip stays "pending", so this
       should always match - but "should always" is precisely the case the
       slip update right above already refuses to trust on its own say-so.
       Zero rows back means that invariant broke; throwing here rolls back
       the slip update too, rather than leaving a slip marked
       approved/rejected against an order stuck on `pending_slip_review`. */
    const orderMoved = await tx
      .update(orders)
      .set({ status: target.orderStatus })
      .where(and(eq(orders.id, orderId), eq(orders.status, "pending_slip_review")))
      .returning({ reference: orders.reference });

    if (orderMoved.length === 0) {
      throw new Error(`bank-transfer decision: order ${orderId} was not in pending_slip_review`);
    }

    return { reference: orderMoved[0].reference };
  });

  if (!outcome) {
    return { error: "Someone has already decided this one." };
  }

  await audit({
    actor: { kind: "admin", id: admin.id },
    action: target.action,
    entityType: "order",
    entityId: orderId,
    detail: { decision, reviewNotes: reviewNotes || null },
  });

  revalidatePath("/admin/payments/transfers");
  revalidatePath(`/admin/payments/transfers/${orderId}`);
  if (outcome.reference) revalidatePath(`/account/orders/${outcome.reference}`);

  return { ok: target.ok };
}
