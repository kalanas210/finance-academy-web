"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { and, eq, ne, sql } from "drizzle-orm";
import { generateRandomString, hashPassword, verifyPassword } from "better-auth/crypto";

import { getAdminSession, requireAdmin } from "@/lib/admin-session";
import { audit } from "@/lib/audit";
import { requireDb, type DbOrTx } from "@/lib/db";
import { adminAccounts, adminSessions, adminUsers } from "@/lib/db/schema";

/**
 * Everything /admin/staff writes: adding an administrator, turning one off and
 * back on, and an admin changing their own password.
 *
 * The UI half of scripts/admin-account.ts, which stays the bootstrap and the
 * recovery path: the FIRST admin cannot be created from inside the panel,
 * because opening the panel needs an admin. Every one after that belongs here,
 * because "add a colleague" should not need a terminal on the VPS, and the
 * alternative it replaces was a hand-written `UPDATE "user" SET is_admin =
 * true` typed into a production console at midnight.
 *
 * Every export begins with `requireAdmin("/admin/staff")`, exactly as
 * subjects-actions.ts and admin-scheduling-actions.ts do. The panel layout
 * already gated the page these are called from, but an action is a network
 * endpoint of its own: a replayed action id reaches this module whether or not
 * the page offering the button still renders, which is the reasoning S6 wrote
 * down for the chat actions. `requireAdmin` here is the admin-instance one from
 * src/lib/admin-session.ts; the deleted helper of that name in
 * src/lib/session.ts read a boolean off a public session, and an import
 * pointing back at it would reopen the door S13 closed.
 *
 * Two things this file must never do, both about the same secret: it never
 * writes a password to a log line, and it never returns a stored hash to a
 * caller. `admin_accounts.password` is read in exactly one place below, handed
 * straight to `verifyPassword`, and discarded.
 */

export type StaffActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  ok?: string;
  /**
   * A newly created administrator and the password generated for them.
   *
   * The only time a password is ever readable, which is why it travels back in
   * the action result rather than being stored anywhere: the same bargain
   * scripts/admin-account.ts makes when it prints one to a terminal. There is
   * no email delivery path for an invite in this build, and asking the creating
   * admin to invent a colleague's password in a form field is worse - that gets
   * a memorable one, typed on a shared screen, onto an account that opens every
   * teacher's identity document.
   */
  created?: { name: string; email: string; password: string };
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Matches src/lib/admin-auth.ts's `minPasswordLength` and the CLI's own copy. */
const MIN_PASSWORD_LENGTH = 12;

/** Better Auth's own shape for an email-and-password account row. */
const CREDENTIAL_ISSUER = "local:credential";
const CREDENTIAL_PROVIDER = "credential";

/**
 * Admin ids are not uuids, so `isUuid` from teacher-queries.ts is the wrong
 * check here: better-auth mints 32-character base64url ids, and this module
 * mints them the same way scripts/admin-account.ts does. The point of the test
 * is only that a tampered hidden field cannot reach a query as something
 * strange, so it accepts the alphabet and a generous length rather than pinning
 * an exact format better-auth could change underneath us.
 */
const ADMIN_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

function field(form: FormData, name: string, max = 320) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** A password is never trimmed: a leading or trailing space is part of it. */
function secret(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value.slice(0, 200) : "";
}

/**
 * A password long enough that nobody is tempted to shorten it, from an alphabet
 * that survives being copied out of a browser into a password manager. Same
 * call, same reasoning, as scripts/admin-account.ts's `generatePassword`.
 */
function generatePassword() {
  return generateRandomString(24, "a-z", "A-Z", "0-9");
}

/** Better Auth mints 32-character ids for its own rows; these match. */
function newId() {
  return randomBytes(24).toString("base64url").slice(0, 32);
}

/**
 * Serialises every status change on the administrator roster.
 *
 * One constant key for the whole table, not one per admin, because the rule
 * being protected is about the SET of active administrators rather than about
 * any one row: two admins disabling two different colleagues at the same
 * instant can each read "there are two active, so one may go" and each commit,
 * leaving a panel nobody can open. A per-row lock lets exactly that through.
 * The table has a handful of rows and this action runs a few times a year, so
 * the global lock costs nothing anybody will ever notice.
 *
 * `hashtextextended` turns the key into the bigint the lock wants, the same
 * device src/lib/chat/access.ts and src/lib/admin-scheduling-actions.ts use.
 */
async function lockAdminRoster(tx: DbOrTx) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended('admin-staff-roster'::text, 0))`,
  );
}

/**
 * Ends every session an administrator is holding.
 *
 * Called on disable and on a password change, and it is not a nicety either
 * time: a panel session lasts eight hours (src/lib/admin-auth.ts), so an
 * account disabled without this keeps working for the rest of the working day,
 * and a password changed because it may have been seen keeps working for the
 * rest of the working day on the old one. src/lib/admin-session.ts refuses a
 * disabled admin on every page as well, but that is the belt to this braces:
 * two independent reasons the session stops working, because the whole account
 * is the thing being taken away.
 *
 * `except` keeps the caller's own session alive when they are changing their
 * own password. Signing somebody out of the screen they just used to do the
 * right thing teaches them not to do it again.
 */
async function revokeSessions(tx: DbOrTx, adminId: string, except?: string | null) {
  await tx
    .delete(adminSessions)
    .where(
      and(eq(adminSessions.userId, adminId), except ? ne(adminSessions.id, except) : undefined),
    );
}

/* ────────────────────────────────────────────────────────────────────────────
   Adding an administrator
   ──────────────────────────────────────────────────────────────────────────── */

export async function addAdminAction(
  _prev: StaffActionState,
  form: FormData,
): Promise<StaffActionState> {
  const admin = await requireAdmin("/admin/staff");
  const db = requireDb();

  const name = field(form, "name", 140);
  const email = field(form, "email").toLowerCase();

  const fieldErrors: Record<string, string> = {};
  if (!name) fieldErrors.name = "Please give this administrator a name.";
  if (!EMAIL_RE.test(email)) fieldErrors.email = "Please enter a valid email address.";
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  /* Checked here so the answer is a sentence rather than a constraint
     violation, and again by the unique index below, because between these two
     statements is exactly where a second admin adding the same colleague
     lands. */
  const [taken] = await db
    .select({ id: adminUsers.id })
    .from(adminUsers)
    .where(eq(adminUsers.email, email))
    .limit(1);

  if (taken) {
    return {
      fieldErrors: {
        email:
          "Somebody with that address is already an administrator. Disable or re-enable them in the list below instead.",
      },
    };
  }

  const password = generatePassword();
  const hash = await hashPassword(password);
  const id = newId();

  try {
    await db.transaction(async (tx) => {
      await tx.insert(adminUsers).values({
        id,
        name,
        email,
        status: "active",
        /* The point of the column. This screen's whole job is answering "who
           let this person in", and a null here means the CLI did. */
        createdBy: admin.id,
      });

      /* The account row is where a password lives, and an admin_users row
         without one is an account that cannot sign in - the exact state the
         S13 migration left the adopted admins in, and a state this path must
         never create by accident. Hence one transaction for both rows. */
      await tx.insert(adminAccounts).values({
        id: newId(),
        issuer: CREDENTIAL_ISSUER,
        accountId: id,
        providerId: CREDENTIAL_PROVIDER,
        userId: id,
        password: hash,
      });
    });
  } catch (error) {
    /* The error is logged, the password is not, and neither is the hash: the
       one secret in scope must not reach a log line by way of an exception. */
    console.error("[admin-staff] could not create an administrator:", error);
    return { error: "That administrator could not be created. Please try again." };
  }

  await audit({
    actor: { kind: "admin", id: admin.id },
    action: "admin.created",
    entityType: "admin_user",
    entityId: id,
    /* The address and the name, never the password or its hash. */
    detail: { name, email },
  });

  revalidatePath("/admin/staff");

  return {
    ok: "Administrator added.",
    created: { name, email, password },
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   Disabling and re-enabling
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Disabling never deletes the row, and there is no delete anywhere on this
 * screen. Nine foreign keys point at `admin_users` - who verified a teacher,
 * who reviewed a slip, who marked a payout batch paid, who scheduled a session
 * - and those columns exist precisely so somebody can be named later. A
 * departed administrator whose row was removed takes every one of those answers
 * with them.
 */
const STATUS_CHANGES = {
  disable: {
    next: "disabled",
    from: "active",
    action: "admin.disabled",
    ok: "That administrator can no longer sign in, and any session they had open is closed.",
  },
  enable: {
    next: "active",
    from: "disabled",
    action: "admin.enabled",
    ok: "That administrator can sign in again, with the password they already had.",
  },
} as const;

export async function setAdminStatusAction(
  _prev: StaffActionState,
  form: FormData,
): Promise<StaffActionState> {
  const admin = await requireAdmin("/admin/staff");
  const db = requireDb();

  const adminId = field(form, "adminId", 64);
  const decision = field(form, "decision", 20);

  /* `Object.hasOwn` rather than a plain lookup, for the reason
     `decideSlipAction` gives: a hidden field is attacker-controllable even from
     an authenticated admin's own devtools, and a value like "constructor"
     resolves through the prototype chain to something truthy. */
  if (!ADMIN_ID_RE.test(adminId) || !Object.hasOwn(STATUS_CHANGES, decision)) {
    return { error: "That is not a change we recognise." };
  }
  const target = STATUS_CHANGES[decision as keyof typeof STATUS_CHANGES];
  const disabling = decision === "disable";

  /* Locking yourself out is one click and a support call, and the person who
     could undo it from the CLI is the person who just lost access. */
  if (disabling && adminId === admin.id) {
    return {
      error:
        "You cannot disable your own account. Ask another administrator to do it if you are leaving.",
    };
  }

  const outcome = await db.transaction(async (tx) => {
    await lockAdminRoster(tx);

    const [row] = await tx
      .select({ id: adminUsers.id, name: adminUsers.name, email: adminUsers.email })
      .from(adminUsers)
      .where(eq(adminUsers.id, adminId))
      .limit(1);

    if (!row) return { kind: "missing" } as const;

    if (disabling) {
      /* The same refusal scripts/admin-account.ts makes, for the same reason:
         an admin panel with no administrator who can open it needs a database
         and that script to come back, and the person who would run it is the
         person who just locked everybody out.

         Phrased as "is anybody else still active" rather than "are there more
         than one", so a target that is ALREADY disabled falls through to the
         guarded update below and is told that, instead of being refused here
         for a reason that is not true of it. */
      const active = await tx
        .select({ id: adminUsers.id })
        .from(adminUsers)
        .where(eq(adminUsers.status, "active"));

      if (!active.some((other) => other.id !== adminId)) {
        return { kind: "last" } as const;
      }
    }

    /* Guarded on the status that was READ, and the result inspected, which is
       the only reason the guard is worth anything - `decideSlipAction` and
       reports.ts both write this same shape. Two admins clicking Disable on one
       row produce one transition; the loser is told, rather than falling
       through into a second audit row for a decision that happened once. */
    const moved = await tx
      .update(adminUsers)
      .set({
        status: target.next,
        disabledAt: disabling ? new Date() : null,
      })
      .where(and(eq(adminUsers.id, adminId), eq(adminUsers.status, target.from)))
      .returning({ id: adminUsers.id });

    if (moved.length === 0) return { kind: "already" } as const;

    /* Inside the transaction, so a rollback can never leave somebody signed out
       of an account that was not actually disabled. */
    if (disabling) await revokeSessions(tx, adminId);

    return { kind: "done", name: row.name, email: row.email } as const;
  });

  if (outcome.kind === "missing") return { error: "That administrator no longer exists." };
  if (outcome.kind === "last") {
    return {
      error:
        "That is the only administrator who can still sign in. Add another one first, then disable this account.",
    };
  }
  if (outcome.kind === "already") {
    return { error: "Somebody has already changed that account. Reload to see where it stands." };
  }

  await audit({
    actor: { kind: "admin", id: admin.id },
    action: target.action,
    entityType: "admin_user",
    entityId: adminId,
    detail: { name: outcome.name, email: outcome.email },
  });

  revalidatePath("/admin/staff");
  return { ok: target.ok };
}

/* ────────────────────────────────────────────────────────────────────────────
   Changing your own password
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * An administrator changes their OWN password, and nobody else's.
 *
 * There is deliberately no "reset this person's password" button beside the
 * other rows. Such a reset hands one admin a password they have read for an
 * account whose audit rows will go on saying the colleague did whatever happens
 * next, and it does it with one click from a browser. `npm run admin --
 * password --email ...` stays the recovery path for a genuinely locked-out
 * administrator, run by somebody who already holds the server.
 */
export async function changeOwnPasswordAction(
  _prev: StaffActionState,
  form: FormData,
): Promise<StaffActionState> {
  const admin = await requireAdmin("/admin/staff");
  const db = requireDb();

  const current = secret(form, "currentPassword");
  const next = secret(form, "newPassword");
  const confirm = secret(form, "confirmPassword");

  const fieldErrors: Record<string, string> = {};
  if (!current) fieldErrors.currentPassword = "Please enter your current password.";
  if (next.length < MIN_PASSWORD_LENGTH) {
    fieldErrors.newPassword = `Please use at least ${MIN_PASSWORD_LENGTH} characters.`;
  } else if (next !== confirm) {
    fieldErrors.confirmPassword = "The two new passwords do not match.";
  }
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  /* The one read of a stored hash in this module. It goes to `verifyPassword`
     and nowhere else: not into the returned state, not into a log line, not
     into the audit detail. */
  const [account] = await db
    .select({ id: adminAccounts.id, password: adminAccounts.password })
    .from(adminAccounts)
    .where(
      and(eq(adminAccounts.userId, admin.id), eq(adminAccounts.providerId, CREDENTIAL_PROVIDER)),
    )
    .limit(1);

  if (!account?.password) {
    /* Unreachable from a signed-in session, which proved a password a moment
       ago by definition, but the account row can be removed underneath one. A
       named message beats a crash on `account.password`. */
    return {
      error:
        "This account has no password set. Ask for one to be set with npm run admin -- password.",
    };
  }

  /* better-auth's own verify, so a password set by this form, by the CLI, or by
     better-auth itself all check against exactly the function the sign-in path
     calls. A hand-rolled comparison here would be a second, weaker copy of the
     only thing standing between a borrowed session and a changed password. */
  if (!(await verifyPassword({ hash: account.password, password: current }))) {
    return { fieldErrors: { currentPassword: "That is not your current password." } };
  }

  const hash = await hashPassword(next);

  /* The session this change is being made from, kept alive below. Read before
     the write, so failing to resolve it costs the caller their own session
     rather than silently leaving every other session open. */
  const currentSessionId = (await getAdminSession())?.session.id ?? null;

  try {
    await db.transaction(async (tx) => {
      await tx
        .update(adminAccounts)
        .set({ password: hash })
        .where(eq(adminAccounts.id, account.id));
      await revokeSessions(tx, admin.id, currentSessionId);
    });
  } catch (error) {
    console.error("[admin-staff] could not change a password:", error);
    return { error: "That password could not be changed. Please try again." };
  }

  await audit({
    actor: { kind: "admin", id: admin.id },
    action: "admin.password_changed",
    entityType: "admin_user",
    entityId: admin.id,
    /* That it happened, never any part of what it changed to. */
    detail: { otherSessionsEnded: true },
  });

  revalidatePath("/admin/staff");
  return {
    ok: "Your password is changed. Anywhere else you were signed in has been signed out.",
  };
}
