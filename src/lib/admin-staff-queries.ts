import "server-only";
import { asc, eq, isNotNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { getDb } from "@/lib/db";
import { adminAccounts, adminUsers, type AdminStatus } from "@/lib/db/schema";

/**
 * Every read behind /admin/staff.
 *
 * A plain module, deliberately NOT `"use server"`, for the reason
 * src/lib/audit.ts spells out at length: every export of a `"use server"`
 * module is a network endpoint, and a function that returns the full
 * administrator roster is not something to publish by accident. The writes live
 * next door in src/lib/admin-staff-actions.ts, where each one re-checks
 * `requireAdmin` for itself.
 *
 * This is the read half of what `npm run admin -- list` does from a terminal
 * (scripts/admin-account.ts). The screen exists because that terminal is on the
 * VPS: adding a colleague should not need an SSH key.
 */

export type StaffRow = {
  id: string;
  name: string;
  email: string;
  status: AdminStatus;
  createdAt: Date;
  disabledAt: Date | null;
  lastSignInAt: Date | null;
  /** The name of the admin who added this one, or null for the CLI-minted first. */
  createdByName: string | null;
  /**
   * Whether an `admin_accounts` row with a password exists at all.
   *
   * The administrators the S13 migration adopted from the old `user.is_admin`
   * flag have an `admin_users` row and no account row: their public password
   * deliberately did not come across, so they cannot sign in until somebody
   * sets one. Without this on screen that account looks entirely healthy and
   * nobody finds out until the person tries to sign in and is told, correctly
   * but unhelpfully, that their password does not match.
   */
  hasPassword: boolean;
};

/**
 * Every administrator, oldest first, with the four facts an accountability
 * screen has to answer: who they are, whether they can still sign in, who let
 * them in, and when they were last here.
 *
 * Oldest first rather than newest, unlike /admin/users: this list is short and
 * stable, and the founding account staying at the top is more useful than the
 * most recent addition being there.
 */
export async function adminStaff(): Promise<StaffRow[]> {
  const db = getDb();
  if (!db) return [];

  /* The self-join that answers "who added this one". `admin_users.created_by`
     references `admin_users.id`, so the same table has to appear twice in the
     query and one of the two needs its own name. Same device
     src/lib/chat/admin-queries.ts uses to put a reporter and a target from the
     one `user` table side by side. */
  const creator = alias(adminUsers, "creator");

  const rows = await db
    .select({
      id: adminUsers.id,
      name: adminUsers.name,
      email: adminUsers.email,
      status: adminUsers.status,
      createdAt: adminUsers.createdAt,
      disabledAt: adminUsers.disabledAt,
      lastSignInAt: adminUsers.lastSignInAt,
      createdByName: creator.name,
    })
    .from(adminUsers)
    .leftJoin(creator, eq(creator.id, adminUsers.createdBy))
    .orderBy(asc(adminUsers.createdAt));

  /**
   * Which of them can actually sign in, as a second small query.
   *
   * It selects the user id and nothing else. A join or a `select()` would have
   * brought `admin_accounts.password` into the request alongside data this
   * screen renders, and a page that never has a password hash in memory cannot
   * leak one into its own serialised payload however it is later edited. That
   * is the same discipline `publicProfile` in src/lib/teacher-queries.ts had to
   * be given after S7 quietly widened the row underneath it.
   *
   * There are a handful of administrators, so the extra round trip costs
   * nothing worth weighing against that.
   */
  const withPassword = new Set(
    (
      await db
        .select({ userId: adminAccounts.userId })
        .from(adminAccounts)
        .where(isNotNull(adminAccounts.password))
    ).map((row) => row.userId),
  );

  return rows.map((row) => ({ ...row, hasPassword: withPassword.has(row.id) }));
}
