import "server-only";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { nextCookies } from "better-auth/next-js";
import { ADMIN_COOKIE_PREFIX } from "@/lib/auth-cookies";
import { dbConfigured, unsafeDb } from "@/lib/db";
import { adminAccounts, adminSessions, adminUsers, adminVerifications } from "@/lib/db/schema";

/**
 * Better Auth again, for administrators only.
 *
 * This is a second, complete instance beside `src/lib/auth.ts`, and the two
 * share nothing but a Postgres pool. That is the whole of S13: an administrator
 * is a row in `admin_users`, not a flag on a row in `user`, so an admin password
 * cannot sign anyone in to the public site and a student session cannot open the
 * panel. Neither instance can validate the other's token, because the token is
 * looked up in a table the other one never reads. The separation is structural,
 * not a check anyone can forget to write.
 *
 * Three things make it hold, and all three have to stay:
 *
 *  - `schema` remaps better-auth's four model names onto the admin tables. The
 *    KEYS must stay `user`/`session`/`account`/`verification`, which is what the
 *    Drizzle adapter looks up; the SQL table names come from the pgTable() calls
 *    in the schema, so `admin_users` and friends are free.
 *  - `advanced.cookiePrefix` gives this instance its own cookie. See
 *    src/lib/auth-cookies.ts for why the default cannot be relied on.
 *  - `disableSignUp` closes the only door that could mint an admin from a
 *    request. Admins are created by scripts/admin-account.ts or by another
 *    signed-in admin, never by anyone posting a form.
 *
 * What is deliberately NOT here: a route handler. The public instance mounts one
 * at /api/auth/[...all] because the site header asks it for a session over HTTP.
 * Nothing in the panel does; sign-in and sign-out are Server Actions calling
 * `adminAuth.api.*` in process, and `nextCookies()` is what lets those set the
 * cookie on the response. Mounting a handler anyway would publish sign-in,
 * forget-password and update-user against admin accounts to the open internet
 * for no gain. `basePath` is still set so the instance's own URL building is
 * coherent; nothing serves it.
 */

export function adminAuthConfigured() {
  return dbConfigured();
}

export const adminAuth = betterAuth({
  appName: "Lemon Learning Admin",

  database: drizzleAdapter(unsafeDb(), {
    provider: "pg",
    /* Keys are Better Auth's model names. Values are the admin tables. */
    schema: {
      user: adminUsers,
      session: adminSessions,
      account: adminAccounts,
      verification: adminVerifications,
    },
  }),

  /**
   * A separate secret if one is set, the shared one if not.
   *
   * The cookies already have different names and the tokens live in different
   * tables, so sharing the secret is not a hole: a forged admin cookie still
   * needs a row in `admin_sessions`. A separate secret is strictly better,
   * because then a leaked public secret cannot even produce a well-signed admin
   * cookie, and rotating one does not sign out the other. It is optional rather
   * than required so that a fresh clone still runs with one secret set.
   *
   * Passed explicitly rather than left to the env fallback: better-auth would
   * otherwise pick up BETTER_AUTH_SECRET on its own, which is the shared case
   * happening silently instead of on purpose.
   */
  secret: process.env.ADMIN_BETTER_AUTH_SECRET ?? process.env.BETTER_AUTH_SECRET,

  /* Same origin as the public site. It must stay path-less: better-auth appends
     basePath to it, and a baseURL that already has a path makes it drop the
     basePath with no warning. */
  baseURL: process.env.BETTER_AUTH_URL ?? "http://localhost:3000",
  basePath: "/api/admin-auth",

  emailAndPassword: {
    enabled: true,
    /* Nothing signs an admin up, so there is no signup to auto-sign-in from. */
    autoSignIn: false,
    /* Longer than the public minimum of 8. An admin account opens every
       student's conversation and every teacher's identity document. */
    minPasswordLength: 12,
    requireEmailVerification: false,
    disableSignUp: true,
  },

  advanced: {
    cookiePrefix: ADMIN_COOKIE_PREFIX,
  },

  /**
   * Eight hours, refreshed at most every fifteen minutes.
   *
   * The public site holds a session for thirty days because a student coming
   * back next month should not have to remember a password. The panel is the
   * opposite case: it is used in sittings, from a desk, and a forgotten open
   * tab is the realistic way an admin session gets used by someone else.
   */
  session: {
    expiresIn: 60 * 60 * 8,
    updateAge: 60 * 15,
  },

  /**
   * The admin columns that live on the same row as the auth user.
   *
   * `input: false` on every one, for the same reason the public instance sets
   * it: none of these may be decided by whoever posted the request. `status` is
   * the one that matters at request time - src/lib/admin-session.ts refuses a
   * session whose admin is disabled, and it can only do that if the column comes
   * back on getSession().
   */
  user: {
    additionalFields: {
      status: { type: "string", required: false, input: false },
      disabledAt: { type: "date", required: false, input: false },
      lastSignInAt: { type: "date", required: false, input: false },
      createdBy: { type: "string", required: false, input: false },
    },
  },

  /* Must stay last, exactly as on the public instance: it is what lets a Server
     Action calling adminAuth.api.* set the session cookie on the response. */
  plugins: [nextCookies()],
});

export type AdminAuthSession = NonNullable<Awaited<ReturnType<typeof adminAuth.api.getSession>>>;
export type AdminAuthUser = AdminAuthSession["user"];
