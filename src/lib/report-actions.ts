"use server";

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/admin-session";
import {
  REPORT_STATE_LABELS,
  transitionReport,
  type ReportState,
} from "@/lib/reports";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * The one place a report changes hands.
 *
 * Deliberately thin. Every rule about which state may follow which, what each
 * one stamps, who gets told and what lands in `audit_log` lives in
 * `src/lib/reports.ts`, because the payment webhooks and any future sweep need
 * the same rules and none of them can call a Server Action. This file reads a
 * form, checks the reader is an admin, and hands over.
 *
 * `ActionState` is imported from `src/lib/teacher-actions.ts` rather than
 * redeclared: `booking-actions` already does the same, and three near-identical
 * shapes is how a `fieldErrors` key quietly stops matching the field it names.
 */

const STATES: ReportState[] = [
  "received",
  "author_notified",
  "awaiting_response",
  "takedown",
  "kept",
  "dismissed",
];

function field(form: FormData, name: string, max = 2_000) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function transitionReportAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const admin = await requireAdmin("/admin");

  const reportId = field(form, "reportId", 40);
  const raw = field(form, "to", 30);
  const outcome = field(form, "outcome", 2_000);

  /* Narrowed to the enum before it reaches the state machine. Anything else
     reads as a bad request rather than reaching a `Record` lookup that would
     hand back undefined and produce a confusing message three frames later. */
  const to = STATES.find((state) => state === raw);
  if (!reportId || !to) return { error: "That is not a decision we recognise." };

  const result = await transitionReport({ admin, reportId, to, outcome });
  if (!result.ok) return { error: result.message };

  revalidatePath("/admin/reports");
  revalidatePath(`/admin/reports/${reportId}`);
  /* The dashboard carries the waiting-reports count, and a takedown changes
     what the conversation screens show. */
  revalidatePath("/admin");
  revalidatePath("/admin/conversations");

  return { ok: `Marked as ${REPORT_STATE_LABELS[to].toLowerCase()}.` };
}
