import "server-only";

import { headers } from "next/headers";

import { requireDb, type DbOrTx } from "@/lib/db";
import { auditLog } from "@/lib/db/schema";

/**
 * The audit_log writer.
 *
 * This lived as a private helper inside `src/lib/teacher-actions.ts`, which is
 * a `"use server"` module. Every export of such a module becomes a
 * network-callable endpoint, so exporting the helper from there would publish
 * an arbitrary audit-row writer to the internet: anyone could POST rows saying
 * whatever they liked into the table whose entire purpose is answering "who
 * did this, and when". Hence a plain module, deliberately NOT `"use server"`,
 * that both the actions and the payment webhooks import.
 *
 * Three differences from the original copy, all of them needed by a caller
 * that is not a signed-in person clicking a button:
 *
 *  - the actor is nullable, because `audit_log.actor_id` already is. A webhook
 *    actor is Stripe, and Stripe does not have a row in `user`.
 *  - reading `headers()` is opt-in. In a webhook the headers belong to the
 *    provider, so recording them as somebody's ip address and browser is worse
 *    than recording nothing, and a future scheduled job has no request at all,
 *    where `headers()` throws outright into the catch below and silently costs
 *    us the row.
 *  - it accepts a database handle, so a caller inside a transaction can have
 *    the audit row commit or roll back with the writes it describes.
 *
 * Action names follow the existing dotted convention: `booking.created`,
 * `payment.fulfilled`, `payment.rejected`, `availability.updated`.
 */

/**
 * Who did it, and which table they are a row in.
 *
 * S13 split administrators out of `user` into `admin_users`, which left
 * `audit_log.actor_id` holding ids from two different tables. It cannot carry a
 * foreign key to both, so the kind is recorded beside the id and this type is
 * what forces every caller to say which one it is passing. Null is the system:
 * a payment webhook, or a scheduled job, where nobody was behind the action.
 *
 * Guessing a default here would be worse than the type noise. An admin decision
 * filed as a student action is a wrong answer to the only question this table
 * exists to answer.
 */
export type AuditActor = { kind: "admin" | "user"; id: string } | null;

export type AuditInput = {
  /** Null for a system or webhook actor. Both audit columns are nullable. */
  actor: AuditActor;
  /** Dotted noun.noun.verb_past, matching the existing convention. */
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  detail?: Record<string, unknown>;
  /**
   * "read-headers" reads cf-connecting-ip then x-forwarded-for and the user
   * agent, as the original helper did, and is right for a Server Action. A
   * webhook and a cron job must pass "none". Defaults to "read-headers".
   */
  request?: "read-headers" | "none";
  /** Join a caller's transaction. Defaults to `requireDb()`. */
  db?: DbOrTx;
};

type RequestFacts = { ipAddress: string | null; userAgent: string | null };

const NO_REQUEST: RequestFacts = { ipAddress: null, userAgent: null };

/**
 * Where the request came from, as far as the front proxy will say.
 *
 * Cloudflare sits in front of the VPS and sets cf-connecting-ip; x-forwarded-for
 * is the fallback for any other proxy and can carry a list, so only the first
 * entry (the client) is kept.
 */
async function requestFacts(): Promise<RequestFacts> {
  const requestHeaders = await headers();
  return {
    ipAddress:
      requestHeaders.get("cf-connecting-ip") ??
      requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      null,
    userAgent: requestHeaders.get("user-agent")?.slice(0, 500) ?? null,
  };
}

/**
 * Writes the audit row. Never throws and never rejects.
 *
 * A failure here must not take down the thing being audited: a webhook that
 * has already taken a student's money does not get to fail because a logging
 * table was unreachable. It is logged loudly instead, because the whole point
 * of the table is being able to answer questions later and a row that silently
 * never arrived is worse than one that arrived late.
 */
export async function audit(input: AuditInput): Promise<void> {
  try {
    await auditOrThrow(input);
  } catch (error) {
    console.error("[audit] FAILED TO RECORD:", input.action, input.entityId ?? "-", error);
  }
}

/**
 * The same row, written so the caller finds out if it was not.
 *
 * `audit()` swallowing its own failures is right almost everywhere: a webhook
 * that has already taken a student's money does not get to fail because a
 * logging table was unreachable, and a cron job has nobody to report to anyway.
 *
 * It is wrong in exactly one place. When the audit row is the PERMISSION rather
 * than a note about it, the swallow turns "this cannot happen without being
 * recorded" into "this happens whether or not it was recorded". The recording
 * player is that place: an admin watching a child's lesson is allowed to do so
 * because the view is logged, so if the log cannot be written the view must not
 * happen. Callers of this must refuse the operation when it rejects.
 */
export async function auditOrThrow({
  actor,
  action,
  entityType,
  entityId,
  detail,
  request = "read-headers",
  db,
}: AuditInput): Promise<void> {
  const handle = db ?? requireDb();
  const facts = request === "read-headers" ? await requestFacts() : NO_REQUEST;

  await handle.insert(auditLog).values({
    actorId: actor?.id ?? null,
    actorKind: actor?.kind ?? null,
    action,
    entityType: entityType ?? null,
    entityId: entityId ?? null,
    detail: detail ?? null,
    ipAddress: facts.ipAddress,
    userAgent: facts.userAgent,
  });
}
