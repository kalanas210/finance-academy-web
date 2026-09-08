"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { requireDb } from "@/lib/db";
import { user as userTable } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/admin-session";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * Suspending and reactivating an account.
 *
 * The gate this writes to has existed since S1 (`isSuspended()` in
 * `src/lib/session.ts`, checked on checkout, chat and joining a lesson) and
 * the schema has carried `suspended_at` / `suspended_reason` since the first
 * migration. Nothing ever set them: this is the admin action that finally
 * does, and it is deliberately the only one. `ActionState` is imported from
 * `src/lib/teacher-actions.ts` rather than redeclared, matching every other
 * action file in the codebase.
 */

function field(form: FormData, name: string, max = 500) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function suspendUserAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const userId = field(form, "userId", 40);
  const reason = field(form, "reason", 500);

  if (!userId) return { error: "That is not an account we recognise." };
  if (!reason) {
    return {
      fieldErrors: {
        reason:
          "Please write a reason. It lands on the audit record and, if this is ever reversed, on the account's own history.",
      },
    };
  }

  const [target] = await db.select().from(userTable).where(eq(userTable.id, userId)).limit(1);
  if (!target) return { error: "That account no longer exists." };

  /* A guard used to sit here refusing any target whose `user.is_admin` was
     set, on the reasoning that suspending an admin from a screen meant for
     ordinary accounts was the wrong tool for that decision. It is gone because
     the risk it protected against is gone: S13 moved administrators out of the
     public `user` table into `admin_users`, behind their own Better Auth
     instance and their own cookie, and nothing in the panel reads
     `user.is_admin` for authorisation any more. Suspending a public account can
     therefore no longer lock anybody out of /admin; it does exactly what the
     button says, which is stop that person booking, chatting and joining
     lessons. Kept, it would refuse a genuine safeguarding suspension on the
     strength of a column that means nothing now, and the accounts it would
     refuse are precisely the historical ones that still carry the stale flag.
     If admin accounts ever need protecting from this screen again, the check
     belongs against `admin_users`, not against a column on `user`. */
  if (target.id === admin.id) return { error: "You cannot suspend your own account." };
  if (target.status === "suspended") return { error: "That account is already suspended." };

  await db
    .update(userTable)
    .set({ status: "suspended", suspendedAt: new Date(), suspendedReason: reason })
    .where(eq(userTable.id, userId));

  await audit({
    actor: { kind: "admin", id: admin.id },
    action: "user.suspended",
    entityType: "user",
    entityId: userId,
    detail: { name: target.name, email: target.email, reason },
  });

  revalidatePath("/admin/users");

  return {
    ok: `${target.name} is suspended. Checkout, chat and joining a lesson all refuse this account until it is reactivated.`,
  };
}

export async function reactivateUserAction(_prev: ActionState, form: FormData): Promise<ActionState> {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const userId = field(form, "userId", 40);
  if (!userId) return { error: "That is not an account we recognise." };

  const [target] = await db.select().from(userTable).where(eq(userTable.id, userId)).limit(1);
  if (!target) return { error: "That account no longer exists." };
  if (target.status !== "suspended") return { error: "That account is not suspended." };

  /* Restoring blindly to "active" would be wrong for the one account shape
     that can legitimately be both things: a 13-15 signup whose parent has
     never approved the consent link, suspended in the meantime for something
     unrelated. `auth-actions.ts`'s own consent-approval action only ever
     lifts a restriction it created, on the same reasoning: an admin's decision here
     must not accidentally overturn a parent's decision that has not been
     made yet. A pending consent restores to "restricted", so the age gate
     keeps refusing booking, chat and lessons exactly as it did before the
     suspension; everyone else restores to "active". */
  const nextStatus = target.consentStatus === "pending" ? ("restricted" as const) : ("active" as const);

  await db
    .update(userTable)
    .set({ status: nextStatus, suspendedAt: null, suspendedReason: null })
    .where(eq(userTable.id, userId));

  await audit({
    actor: { kind: "admin", id: admin.id },
    action: "user.reactivated",
    entityType: "user",
    entityId: userId,
    detail: { name: target.name, email: target.email, restoredStatus: nextStatus },
  });

  revalidatePath("/admin/users");

  return {
    ok:
      nextStatus === "restricted"
        ? `${target.name} is no longer suspended, but still cannot book, chat or join lessons until their parent approves the consent link.`
        : `${target.name} can book, chat and join lessons again.`,
  };
}
