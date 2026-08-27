"use server";

import { randomBytes } from "node:crypto";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { auth, authConfigured } from "@/lib/auth";
import { requireDb } from "@/lib/db";
import { consents, user as userTable } from "@/lib/db/schema";
import { CONSENT_SCOPE, evaluateAgeGate } from "@/lib/age";
import { safeNext } from "@/lib/session";
import {
  consentUrl,
  emailConfigured,
  sendConsentApprovedEmail,
  sendParentalConsentEmail,
  sendWelcomeEmail,
} from "@/lib/email";

/**
 * Signup, login, logout and parental consent.
 *
 * Everything that decides what an account may do runs here, on the server.
 * The signup form can be edited by anyone with a browser, so the age gate is
 * re-run from the submitted date of birth and the role flags are never read
 * from the request at all.
 */

export type AuthFormState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  /** Set when the age gate refuses outright, so the page can soften the tone. */
  refused?: boolean;
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** A parent has a fortnight to act before the link has to be reissued. */
const CONSENT_TTL_MS = 14 * 24 * 60 * 60 * 1000;

function field(form: FormData, name: string, max = 320) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** 32 URL-safe characters. Long enough that guessing a consent link is hopeless. */
function consentToken() {
  return randomBytes(24).toString("base64url");
}

/**
 * A small throttle in front of the credential endpoints.
 *
 * Better Auth has its own rate limiter, but it only sees requests that arrive
 * over HTTP through its route handler. These Server Actions call auth.api.*
 * in process, so they walk straight past it, which would leave unlimited
 * password guessing against accounts belonging to children.
 *
 * It is per process and in memory, which is honest for the deployment model:
 * one Node process on one VPS. If the app is ever run across several
 * processes this has to move into Postgres, and there is a rate-limit table
 * available in Better Auth for exactly that.
 */
const ATTEMPTS = new Map<string, { count: number; resetAt: number }>();
const WINDOW_MS = 15 * 60 * 1000;

/**
 * Per bucket, in one 15 minute window.
 *
 * The account limit is the tight one, because that is the bucket an attacker
 * has to get through to reach a particular student's password. The address
 * limit is deliberately loose: our students sit in school computer rooms and
 * share one public address between a whole class, so a tight per-address cap
 * would lock out a lab full of children to slow down an attacker who can
 * change address anyway.
 */
const LIMITS = { account: 10, address: 60, signup: 20 } as const;

function throttled(key: string, max: number) {
  const now = Date.now();
  const entry = ATTEMPTS.get(key);

  if (!entry || entry.resetAt < now) {
    ATTEMPTS.set(key, { count: 1, resetAt: now + WINDOW_MS });
    /* Opportunistic sweep, so the map cannot grow without bound. */
    if (ATTEMPTS.size > 5000) {
      for (const [k, v] of ATTEMPTS) if (v.resetAt < now) ATTEMPTS.delete(k);
    }
    return false;
  }

  entry.count += 1;
  return entry.count > max;
}

/** Signing in successfully clears the account's budget. */
function clearThrottle(key: string) {
  ATTEMPTS.delete(key);
}

function tooManyAttempts(): AuthFormState {
  return {
    error: "Too many attempts. Please wait a few minutes and try again.",
  };
}

/**
 * A best-effort caller identity for throttling.
 *
 * These headers are set by whatever sits in front of the app, and a direct
 * caller can spoof them, so this buckets honest traffic rather than stopping a
 * determined attacker. On the VPS, Cloudflare sets cf-connecting-ip and it is
 * the value worth trusting; everything else is a fallback.
 */
function clientKey(requestHeaders: Headers) {
  return (
    requestHeaders.get("cf-connecting-ip") ??
    requestHeaders.get("x-real-ip") ??
    requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown"
  );
}

function unavailable(): AuthFormState {
  return {
    error:
      "Accounts are not available in this environment yet. Start the database with docker compose up -d and set DATABASE_URL.",
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   Signup
   ──────────────────────────────────────────────────────────────────────────── */

export async function signupAction(
  _prev: AuthFormState,
  form: FormData,
): Promise<AuthFormState> {
  if (!authConfigured()) return unavailable();

  const requestHeaders = await headers();
  if (throttled(`signup:${clientKey(requestHeaders)}`, LIMITS.signup)) return tooManyAttempts();

  const name = field(form, "name", 200);
  const email = field(form, "email").toLowerCase();
  const password = String(form.get("password") ?? "").slice(0, 200);
  const dateOfBirth = field(form, "dateOfBirth", 20);
  const parentName = field(form, "parentName", 200);
  const parentEmail = field(form, "parentEmail").toLowerCase();

  const fieldErrors: Record<string, string> = {};
  if (!name) fieldErrors.name = "Please enter your full name.";
  if (!EMAIL_RE.test(email)) fieldErrors.email = "Please enter a valid email address.";
  if (password.length < 8) fieldErrors.password = "Please use at least 8 characters.";
  if (parentEmail && !EMAIL_RE.test(parentEmail)) {
    fieldErrors.parentEmail = "Please enter a valid email address.";
  }
  if (parentEmail && parentEmail === email) {
    fieldErrors.parentEmail = "Please use a different address from the student's own.";
  }

  const gate = evaluateAgeGate({ dateOfBirth, parentEmail });

  if (!gate.ok) {
    if (gate.reason === "parent_email_required") fieldErrors.parentEmail = gate.message;
    else if (gate.reason === "under_13") {
      return { error: gate.message, refused: true, fieldErrors };
    } else fieldErrors.dateOfBirth = gate.message;
  }

  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };
  if (!gate.ok) return { error: gate.message };

  const db = requireDb();

  /* Better Auth creates the row and, because autoSignIn is on, the session
     cookie too. Everything after this point decorates that row. */
  let userId: string;
  try {
    const created = await auth.api.signUpEmail({
      body: { name, email, password },
      headers: requestHeaders,
    });
    userId = created.user.id;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/exist|unique|duplicate/i.test(message)) {
      return { fieldErrors: { email: "There is already an account with that email address." } };
    }
    console.error("[auth] signup failed:", error);
    return { error: "We could not create the account just now. Please try again." };
  }

  const token = gate.consentKind === "parental" ? consentToken() : null;
  const now = new Date();
  let consentRecorded = true;

  try {
    await db.transaction(async (tx) => {
      await tx
        .update(userTable)
        .set({
          dateOfBirth: gate.dateOfBirth,
          parentName: parentName || null,
          parentEmail: parentEmail || null,
          status: gate.restricted ? "restricted" : "active",
          consentStatus: gate.restricted ? "pending" : "approved",
        })
        .where(eq(userTable.id, userId));

      await tx.insert(consents).values({
        userId,
        kind: gate.consentKind,
        status: gate.restricted ? "pending" : "approved",
        parentName: parentName || null,
        parentEmail: parentEmail || null,
        token,
        scope: [...CONSENT_SCOPE],
        requestedAt: now,
        respondedAt: gate.restricted ? null : now,
        expiresAt: token ? new Date(now.getTime() + CONSENT_TTL_MS) : null,
      });
    });
  } catch (error) {
    consentRecorded = false;

    /* The account row already exists, created by Better Auth with the column
       defaults, which means status 'active' and no consent. For a minor that
       is the wrong way to fail. Close the account down as a second, separate
       write, so a student is never left able to book on the strength of a
       consent record that was never written. */
    console.error("[auth] SIGNED UP BUT CONSENT NOT RECORDED, fix by hand:", {
      userId,
      email,
      band: gate.band,
      error,
    });

    try {
      await db
        .update(userTable)
        .set({ status: "restricted", consentStatus: "pending" })
        .where(eq(userTable.id, userId));
    } catch (secondary) {
      console.error("[auth] AND THE ACCOUNT COULD NOT BE RESTRICTED, suspend it by hand:", {
        userId,
        email,
        error: secondary,
      });
    }
  }

  /* Email never blocks signup. With no RESEND_API_KEY these log the body, and
     the consent link is read from the server console in development. A token
     whose row was never written would be a link that can never work, so it is
     only sent when the write succeeded. */
  if (consentRecorded && token && parentEmail) {
    await sendParentalConsentEmail({
      to: parentEmail,
      parentName: parentName || null,
      studentName: name,
      token,
    });
    if (!emailConfigured()) {
      console.info(`[consent] approval link for ${name}: ${consentUrl(token)}`);
    }
  }
  await sendWelcomeEmail({
    to: email,
    name,
    restricted: gate.restricted || !consentRecorded,
  });

  redirect("/account");
}

/* ────────────────────────────────────────────────────────────────────────────
   Login and logout
   ──────────────────────────────────────────────────────────────────────────── */

export async function loginAction(
  _prev: AuthFormState,
  form: FormData,
): Promise<AuthFormState> {
  if (!authConfigured()) return unavailable();

  const requestHeaders = await headers();
  const email = field(form, "email").toLowerCase();
  const password = String(form.get("password") ?? "").slice(0, 200);
  const next = field(form, "next", 512);

  const fieldErrors: Record<string, string> = {};
  if (!EMAIL_RE.test(email)) fieldErrors.email = "Please enter a valid email address.";
  if (!password) fieldErrors.password = "Please enter your password.";
  if (Object.keys(fieldErrors).length > 0) return { fieldErrors };

  /* Throttle on the account as well as the caller, so distributing the guesses
     across addresses does not buy an attacker unlimited attempts at one
     student's password. */
  const accountBucket = `login:${email}`;
  if (
    throttled(accountBucket, LIMITS.account) ||
    throttled(`login-ip:${clientKey(requestHeaders)}`, LIMITS.address)
  ) {
    return tooManyAttempts();
  }

  try {
    await auth.api.signInEmail({ body: { email, password }, headers: requestHeaders });
    clearThrottle(accountBucket);
  } catch {
    /* Deliberately one message for both a wrong password and an unknown
       address, so the form cannot be used to discover who has an account. */
    return { error: "That email and password do not match an account." };
  }

  redirect(safeNext(next));
}

export async function logoutAction() {
  if (authConfigured()) {
    try {
      await auth.api.signOut({ headers: await headers() });
    } catch (error) {
      console.error("[auth] sign out failed:", error);
    }
  }
  redirect("/");
}

/* ────────────────────────────────────────────────────────────────────────────
   Parental consent
   ──────────────────────────────────────────────────────────────────────────── */

export type ConsentActionState = { error?: string; done?: boolean };

export async function approveConsentAction(
  _prev: ConsentActionState,
  form: FormData,
): Promise<ConsentActionState> {
  if (!authConfigured()) return { error: unavailable().error };

  const token = field(form, "token");
  if (!token) return { error: "That approval link is not valid." };

  const db = requireDb();
  const requestHeaders = await headers();

  const [row] = await db.select().from(consents).where(eq(consents.token, token)).limit(1);
  if (!row) return { error: "That approval link is not valid or has already been used." };
  if (row.status === "approved") return { done: true };

  const now = new Date();

  if (row.expiresAt && row.expiresAt.getTime() < now.getTime()) {
    /* Mark it so the row stops looking merely pending in the admin queue. */
    await db.update(consents).set({ status: "expired" }).where(eq(consents.id, row.id));
    return {
      error:
        "That approval link has expired. Ask your child to sign in and request a new one, and we will email it to you.",
    };
  }

  if (row.status !== "pending") {
    return { error: "That approval link is no longer active." };
  }

  const [student] = await db
    .select({
      id: userTable.id,
      name: userTable.name,
      email: userTable.email,
      status: userTable.status,
    })
    .from(userTable)
    .where(eq(userTable.id, row.userId))
    .limit(1);

  if (!student) return { error: "That approval link is not valid." };

  await db.transaction(async (tx) => {
    await tx
      .update(consents)
      .set({
        status: "approved",
        respondedAt: now,
        /* Retiring the token makes the emailed URL single use, so a link left
           sitting in an inbox or a proxy log cannot be replayed later. */
        token: null,
        /* Best-effort transport hints for the audit trail, not proof of who
           acted. Both are supplied by the caller's side of the connection.
           cf-connecting-ip is the one Cloudflare sets and the only one worth
           preferring on the VPS. */
        ipAddress: clientKey(requestHeaders).slice(0, 100),
        userAgent: requestHeaders.get("user-agent")?.slice(0, 500) ?? null,
      })
      .where(eq(consents.id, row.id));

    /* The mirror on the user row is what the booking and chat gates read.
       Only the restriction this consent created is lifted: a suspended
       account stays suspended, because suspension is an admin decision that a
       parent clicking a link has no business overturning. */
    await tx
      .update(userTable)
      .set({
        consentStatus: "approved",
        ...(student.status === "restricted" ? { status: "active" as const } : {}),
      })
      .where(eq(userTable.id, row.userId));
  });

  await sendConsentApprovedEmail({ to: student.email, studentName: student.name });

  return { done: true };
}
