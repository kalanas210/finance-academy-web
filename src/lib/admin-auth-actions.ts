"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { adminAuth, adminAuthConfigured } from "@/lib/admin-auth";
import { ADMIN_LOGIN, safeAdminNext } from "@/lib/admin-session";
import { audit } from "@/lib/audit";
import { clearThrottle, clientKey, LIMITS, throttled } from "@/lib/auth-throttle";
import { getDb } from "@/lib/db";
import { adminUsers } from "@/lib/db/schema";

/**
 * Signing in and out of the admin panel.
 *
 * The counterpart of the login half of src/lib/auth-actions.ts, and separate
 * from it on purpose: these call `adminAuth.api.*`, so a password posted here is
 * checked against `admin_accounts` and nothing else. There is no signup action
 * because there is no admin signup - see scripts/admin-account.ts and
 * src/lib/admin-staff-actions.ts for the only two ways an admin comes to exist.
 */

export type AdminFormState = {
  error?: string;
  fieldErrors?: Record<string, string>;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function field(form: FormData, name: string, max = 320) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function adminLoginAction(
  _prev: AdminFormState,
  form: FormData,
): Promise<AdminFormState> {
  if (!adminAuthConfigured()) {
    return {
      error:
        "The admin panel needs a database. Start it with docker compose up -d and set DATABASE_URL.",
    };
  }

  const requestHeaders = await headers();
  const email = field(form, "email").toLowerCase();
  const password = String(form.get("password") ?? "").slice(0, 200);
  const next = field(form, "next", 512);

  const fieldErrors: Record<string, string> = {};
  if (!EMAIL_RE.test(email)) fieldErrors.email = "Please enter a valid email address.";
  if (!password) fieldErrors.password = "Please enter your password.";
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  /* Throttle the account as well as the caller: spreading five guesses each
     across a hundred addresses must not buy an attacker five hundred guesses at
     one administrator's password. */
  const accountBucket = `admin-login:${email}`;
  if (
    throttled(accountBucket, LIMITS.admin) ||
    throttled(`admin-login-ip:${clientKey(requestHeaders)}`, LIMITS.address)
  ) {
    return { error: "Too many attempts. Please wait a few minutes and try again." };
  }

  let adminId: string;
  try {
    const result = await adminAuth.api.signInEmail({
      body: { email, password },
      headers: requestHeaders,
    });
    adminId = result.user.id;
  } catch {
    /* One message for a wrong password, an unknown address and an address that
       belongs to a student rather than an admin. The form must not be usable to
       find out which administrators exist. */
    return { error: "That email and password do not match an administrator account." };
  }

  /**
   * A disabled account can still hold a correct password, and better-auth has no
   * opinion about our `status` column, so it signs in happily. The panel refuses
   * it on every page (src/lib/admin-session.ts), but letting the sign-in appear
   * to succeed and then bouncing to a blank login is a confusing way to say no.
   * Refuse it here, and end the session that was just opened.
   */
  const db = getDb();
  const row = db
    ? (await db.select().from(adminUsers).where(eq(adminUsers.id, adminId)).limit(1))[0]
    : undefined;

  if (row && row.status !== "active") {
    try {
      await adminAuth.api.signOut({ headers: await headers() });
    } catch (error) {
      console.error("[admin-auth] could not end a disabled account's session:", error);
    }
    return { error: "That administrator account has been disabled." };
  }

  clearThrottle(accountBucket);

  if (db) {
    try {
      await db
        .update(adminUsers)
        .set({ lastSignInAt: new Date() })
        .where(eq(adminUsers.id, adminId));
    } catch (error) {
      /* A stamp, not a permission. Failing to write it must not refuse a sign-in
         that has already been authenticated. */
      console.error("[admin-auth] could not stamp last sign-in:", error);
    }
  }

  await audit({
    actor: { kind: "admin", id: adminId },
    action: "admin.signed_in",
    entityType: "admin_user",
    entityId: adminId,
  });

  redirect(safeAdminNext(next));
}

export async function adminLogoutAction() {
  const admin = await currentAdminIdQuietly();

  if (adminAuthConfigured()) {
    try {
      await adminAuth.api.signOut({ headers: await headers() });
    } catch (error) {
      console.error("[admin-auth] sign out failed:", error);
    }
  }

  if (admin) {
    await audit({
      actor: { kind: "admin", id: admin },
      action: "admin.signed_out",
      entityType: "admin_user",
      entityId: admin,
    });
  }

  /* Back to the panel's own door, never the public site's. */
  redirect(ADMIN_LOGIN);
}

/**
 * The signing-out admin's id, read before the session is destroyed.
 *
 * Its own helper rather than an import from admin-session.ts because that module
 * refuses a disabled account, and a disabled admin signing out is exactly the
 * case where the row is still worth writing.
 */
async function currentAdminIdQuietly() {
  if (!adminAuthConfigured()) return null;
  try {
    const session = await adminAuth.api.getSession({ headers: await headers() });
    return session?.user.id ?? null;
  } catch {
    return null;
  }
}
