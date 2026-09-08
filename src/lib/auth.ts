import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { dbConfigured, unsafeDb } from "@/lib/db";
import { account, session, user, verification } from "@/lib/db/schema";

/**
 * Better Auth, wired to the same Postgres the rest of the app uses.
 *
 * Email and password only for now. Social providers would each need their own
 * client credentials and none are in scope for the marketplace.
 *
 * The instance is always constructed, even with no DATABASE_URL, because the
 * route handler needs it at module load. postgres.js opens no socket until a
 * query runs, so this is free. `authConfigured()` is what the UI checks before
 * offering a sign-in form.
 */

export function authConfigured() {
  return dbConfigured();
}

export const auth = betterAuth({
  appName: "Lemon Learning",

  database: drizzleAdapter(unsafeDb(), {
    provider: "pg",
    /* Keys are Better Auth's model names, values are our Drizzle tables. */
    schema: { user, session, account, verification },
  }),

  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",

  emailAndPassword: {
    enabled: true,
    /* Signing up signs you in. The age gate has already run by this point, so
       there is nothing left to check between the two. */
    autoSignIn: true,
    minPasswordLength: 8,
    /* Email verification is not gating anything yet. Turning it on before the
       Resend domain is verified would lock every new account out. */
    requireEmailVerification: false,
  },

  /**
   * The marketplace columns that live on the same row as the auth user.
   *
   * Every one is `input: false`: none of them may be set by whoever is posting
   * the signup form. Roles, account status and consent are decided by the
   * server after the age gate has run, and written with Drizzle directly.
   * S13 removed `isAdmin` from this list. Administrators are rows in
   * `admin_users` now, read by the second instance in src/lib/admin-auth.ts, so
   * a flag on a public account decides nothing and does not belong on the
   * public session type at all.
   *
   * Declaring these here is what makes them come back on `getSession()`, which
   * is where the booking, chat and lesson gates read them from.
   */
  user: {
    additionalFields: {
      dateOfBirth: { type: "string", required: false, input: false },
      region: { type: "string", required: false, input: false },
      timezone: { type: "string", required: false, input: false },
      isStudent: { type: "boolean", required: false, input: false },
      isTeacher: { type: "boolean", required: false, input: false },
      status: { type: "string", required: false, input: false },
      parentName: { type: "string", required: false, input: false },
      parentEmail: { type: "string", required: false, input: false },
      consentStatus: { type: "string", required: false, input: false },
    },
  },

  session: {
    expiresIn: 60 * 60 * 24 * 30,
    updateAge: 60 * 60 * 24,
  },

  /* Must stay last: it is what lets a Server Action calling auth.api.* set the
     session cookie on the response. */
  plugins: [nextCookies()],
});

export type AuthSession = NonNullable<Awaited<ReturnType<typeof auth.api.getSession>>>;
export type AuthUser = AuthSession["user"];
