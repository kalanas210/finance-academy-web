import "server-only";

import { desc, ilike, or } from "drizzle-orm";

import { getDb } from "@/lib/db";
import { user as userTable, type User } from "@/lib/db/schema";

/**
 * The admin account list: search and read only.
 *
 * A sibling to `teacher-queries.ts`, split from `user-actions.ts` the same
 * way that file is split from `teacher-actions.ts`: this module never writes
 * a row, so a `"use server"` action file gaining an unrelated network
 * endpoint is not a risk anyone has to reason about here.
 */

export type AdminUserRow = Pick<
  User,
  | "id"
  | "name"
  | "email"
  | "status"
  | "suspendedAt"
  | "suspendedReason"
  | "isStudent"
  | "isTeacher"
  | "isAdmin"
  | "region"
  | "consentStatus"
  | "createdAt"
>;

/** Nothing on this screen has any business reading ten thousand accounts. */
const MAX_ROWS = 100;

export async function searchUsers(input: { q?: string; limit?: number } = {}): Promise<AdminUserRow[]> {
  const db = getDb();
  if (!db) return [];

  const q = (input.q ?? "").trim();

  /* Escaped, matching `searchConversations`'s own convention: `%` and `_` are
     wildcards in LIKE, and a search for "100%" should not quietly match
     everyone. */
  const needle = q ? `%${q.replace(/([\\%_])/g, "\\$1")}%` : null;
  const match = needle ? or(ilike(userTable.name, needle), ilike(userTable.email, needle)) : undefined;

  return db
    .select({
      id: userTable.id,
      name: userTable.name,
      email: userTable.email,
      status: userTable.status,
      suspendedAt: userTable.suspendedAt,
      suspendedReason: userTable.suspendedReason,
      isStudent: userTable.isStudent,
      isTeacher: userTable.isTeacher,
      isAdmin: userTable.isAdmin,
      region: userTable.region,
      consentStatus: userTable.consentStatus,
      createdAt: userTable.createdAt,
    })
    .from(userTable)
    .where(match)
    .orderBy(desc(userTable.createdAt))
    .limit(Math.min(Math.max(Math.trunc(input.limit ?? 50), 1), MAX_ROWS));
}
