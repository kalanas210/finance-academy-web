import { NextResponse } from "next/server";

import { getCurrentAdmin } from "@/lib/admin-session";
import { exportPayoutBatchCsv } from "@/lib/payouts";

/**
 * Downloading one payout batch as a CSV.
 *
 * `getCurrentAdmin`, not `requireAdmin`: `requireAdmin` redirects, which is the
 * right answer for a page and the wrong one here, the same discipline the two
 * Google OAuth routes hold. A redirect to the panel's sign-in page for an
 * unauthorised caller would confirm the endpoint exists and behaves; a plain
 * 404 does not.
 *
 * The ADMIN session, not the public one. S13 moved administrators into
 * `admin_users` with their own cookie, so `getCurrentUser()` plus
 * `user.isAdmin` - what stood here - now answers null for every administrator,
 * and because this route is the target of a download link on
 * /admin/payouts/<id> the symptom would be a button that quietly does nothing
 * rather than an authorisation error anybody could read. There is no
 * `admin.isAdmin` to check afterwards: being a row in that table is the whole
 * of being an administrator.
 *
 * `exportPayoutBatchCsv` (in `src/lib/payouts.ts`) does everything that
 * matters: it picks the Wise Business format or the plain bank-transfer
 * format from the batch's own currency, stamps `exported_at`/`status: "ready"`
 * the first time, and writes a `payout.batch_exported` audit row naming the
 * admin who downloaded it, whether or not this is the call that flips the
 * status. A file naming every teacher's bank account and how much they are
 * owed is exactly the kind of thing `audit_log` exists to answer "who has
 * seen this" about later.
 */

export const dynamic = "force-dynamic";

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await context.params;

  const admin = await getCurrentAdmin();
  if (!admin) return notFound();

  /* This id is an `admin_users` row, and the only thing `exportPayoutBatchCsv`
     does with it is name the actor on its own audit row - which therefore has
     to be filed with actor kind "admin", or the one record of who read a file
     full of teachers' bank details points at whichever student shares the
     uuid, or at nobody at all. This is now the function's only caller. */
  const result = await exportPayoutBatchCsv({ batchId: id, actorId: admin.id });
  if (!result) return notFound();

  return new NextResponse(result.csv, {
    headers: {
      "Content-Type": `${result.contentType}; charset=utf-8`,
      "Content-Disposition": `attachment; filename="${asciiFilename(result.filename)}"`,
      "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      Vary: "Cookie",
    },
  });
}

function notFound() {
  return new NextResponse(null, {
    status: 404,
    headers: {
      "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
      Vary: "Cookie",
    },
  });
}

/** The filename is built from a batch reference and a currency code, both of
    which are already ASCII, but the fallback protects the header from ever
    throwing on a value that stops being one. */
function asciiFilename(name: string) {
  return /^[\x20-\x7E]+$/.test(name) ? name : "payout-batch.csv";
}
