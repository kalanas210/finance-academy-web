/**
 * The only way an administrator comes into existence from a cold start.
 *
 * Run with `npm run admin -- <command>`:
 *
 *   npm run admin -- list
 *   npm run admin -- create --email you@example.com --name "Your Name"
 *   npm run admin -- password --email you@example.com
 *   npm run admin -- disable --email someone@example.com
 *   npm run admin -- enable  --email someone@example.com
 *
 * Before S13 an admin was made with a hand-written `UPDATE "user" SET is_admin
 * = true`, which is exactly the kind of instruction that gets pasted into a
 * production console at midnight. Administrators now have their own table,
 * their own passwords and their own sessions, and this script is the bootstrap:
 * the first admin cannot be created from inside the panel, because opening the
 * panel needs an admin. Every one after that can be added from /admin/staff by
 * an admin who is already signed in.
 *
 * Like scripts/seed-mock.ts this is a plain Node script, so it cannot import
 * anything marked "server-only" - that rules out @/lib/db and @/lib/admin-auth.
 * It opens its own postgres connection and closes it again at the end. The
 * password hashing is better-auth's own (`better-auth/crypto`), not a hand-
 * rolled copy, so a password set here verifies against exactly the same
 * function the sign-in path calls.
 *
 * A password is never echoed back except once, at creation, when the script
 * generated it. Passing --password puts it in your shell history; leaving it
 * off is the safer habit.
 */

import { loadEnvConfig } from "@next/env";

loadEnvConfig(process.cwd());

import { randomBytes } from "node:crypto";
import { generateRandomString, hashPassword } from "better-auth/crypto";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq } from "drizzle-orm";
import postgres from "postgres";
import * as schema from "../src/lib/db/schema";

const { adminAccounts, adminUsers } = schema;

/** Better Auth's own shape for an email-and-password account row. */
const CREDENTIAL_ISSUER = "local:credential";
const CREDENTIAL_PROVIDER = "credential";

/** Matches src/lib/admin-auth.ts. A shorter password is refused at sign-in. */
const MIN_PASSWORD_LENGTH = 12;

function usage(message?: string): never {
  if (message) console.error(`\n  ${message}\n`);
  console.error(
    [
      "  Usage: npm run admin -- <command> [options]",
      "",
      "    list                             every administrator and their status",
      "    create --email E --name N        add one, printing a generated password",
      "    password --email E               set a new password, printed once",
      "    disable --email E                refuse sign-in, keep every record",
      "    enable --email E                 let a disabled account back in",
      "",
      "    --password P                     use this instead of a generated one",
      "",
    ].join("\n"),
  );
  process.exit(message ? 1 : 0);
}

/** `--flag value` pairs, which is all this needs. */
function parseArgs(argv: string[]) {
  const out: Record<string, string> = {};
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const value = argv[i + 1];
    if (!value || value.startsWith("--")) usage(`--${key} needs a value.`);
    out[key] = value;
    i += 1;
  }
  return out;
}

/**
 * A password long enough that nobody is tempted to shorten it, and made of
 * characters that survive being copied out of a terminal into a password
 * manager without a shell eating one of them.
 */
function generatePassword() {
  return generateRandomString(24, "a-z", "A-Z", "0-9");
}

/** Better Auth mints 32-character ids for its own rows; these match. */
function newId() {
  return randomBytes(24).toString("base64url").slice(0, 32);
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  if (!command || command === "help" || command === "--help") usage();

  const args = parseArgs(rest);
  const url = process.env.DATABASE_URL;
  if (!url) {
    usage("DATABASE_URL is not set. Start Postgres with docker compose up -d.");
  }

  const sql = postgres(url, { max: 1 });
  const db = drizzle(sql, { schema });

  try {
    if (command === "list") {
      const rows = await db.select().from(adminUsers).orderBy(adminUsers.createdAt);
      const accounts = await db.select().from(adminAccounts);
      const withPassword = new Set(accounts.filter((a) => a.password).map((a) => a.userId));

      if (rows.length === 0) {
        console.log("\n  No administrators yet. Create one with:");
        console.log('    npm run admin -- create --email you@example.com --name "Your Name"\n');
        return;
      }

      console.log("");
      for (const row of rows) {
        const state = withPassword.has(row.id) ? row.status : `${row.status}, NO PASSWORD SET`;
        console.log(`  ${row.email.padEnd(34)} ${row.name.padEnd(22)} ${state}`);
      }
      console.log("");
      return;
    }

    const email = (args.email ?? "").trim().toLowerCase();
    if (!email) usage("--email is required.");

    const existing = (
      await db.select().from(adminUsers).where(eq(adminUsers.email, email)).limit(1)
    )[0];

    if (command === "disable" || command === "enable") {
      if (!existing) usage(`No administrator with the address ${email}.`);
      const disabling = command === "disable";

      /* Refusing to disable the last one is not a nicety. An admin panel with no
         admin who can open it needs this script and a database to get back, and
         the person who would run it is the person who just locked themselves
         out. */
      if (disabling) {
        const active = await db.select().from(adminUsers).where(eq(adminUsers.status, "active"));
        if (active.length <= 1) usage("That is the only active administrator. Add another first.");
      }

      await db
        .update(adminUsers)
        .set({
          status: disabling ? "disabled" : "active",
          disabledAt: disabling ? new Date() : null,
        })
        .where(eq(adminUsers.id, existing.id));

      /* Disabling has to take the live sessions with it, or the account keeps
         working for up to eight hours after being turned off. */
      if (disabling) {
        await sql`DELETE FROM admin_sessions WHERE user_id = ${existing.id}`;
      }

      console.log(`\n  ${email} is now ${disabling ? "disabled" : "active"}.\n`);
      return;
    }

    if (command !== "create" && command !== "password") usage(`Unknown command: ${command}`);

    const password = args.password ?? generatePassword();
    if (password.length < MIN_PASSWORD_LENGTH) {
      usage(`A password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
    }
    const hash = await hashPassword(password);

    if (command === "create") {
      if (existing) usage(`${email} is already an administrator. Use password to reset it.`);
      const name = (args.name ?? "").trim();
      if (!name) usage("--name is required when creating an administrator.");

      const id = newId();
      await db.insert(adminUsers).values({ id, name, email, status: "active" });
      await db.insert(adminAccounts).values({
        id: newId(),
        issuer: CREDENTIAL_ISSUER,
        accountId: id,
        providerId: CREDENTIAL_PROVIDER,
        userId: id,
        password: hash,
      });

      console.log(`\n  Created ${email}.`);
    } else {
      if (!existing) usage(`No administrator with the address ${email}.`);

      const account = (
        await db.select().from(adminAccounts).where(eq(adminAccounts.userId, existing.id)).limit(1)
      )[0];

      if (account) {
        await db
          .update(adminAccounts)
          .set({ password: hash })
          .where(eq(adminAccounts.id, account.id));
      } else {
        /* The administrators S13 adopted from the old `user.is_admin` flag have
           a row here but no account: their public password deliberately did not
           come across. This is where they get one. */
        await db.insert(adminAccounts).values({
          id: newId(),
          issuer: CREDENTIAL_ISSUER,
          accountId: existing.id,
          providerId: CREDENTIAL_PROVIDER,
          userId: existing.id,
          password: hash,
        });
      }

      /* A password reset ends every session opened with the old one. */
      await sql`DELETE FROM admin_sessions WHERE user_id = ${existing.id}`;

      console.log(`\n  Reset the password for ${email}.`);
    }

    if (args.password) {
      console.log("  The password you passed is set. It is in your shell history.\n");
    } else {
      console.log(`  Password: ${password}`);
      console.log("  This is the only time it is shown. Put it somewhere safe.\n");
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error) => {
  console.error("\n  Failed:", error instanceof Error ? error.message : error, "\n");
  process.exit(1);
});
