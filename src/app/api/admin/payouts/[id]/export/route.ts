import { NextResponse } from "next/server";

import { exportPayoutBatchCsv } from "@/lib/payouts";
import { getCurrentUser } from "@/lib/session";

/**
 * Downloading one payout batch as a CSV.
 *
 * `getCurrentUser`, not `requireAdmin`: `requireAdmin` redirects, which is the
 * right answer for a page and the wrong one here, matching the recording
 * player's own route. A redirect to /account for an unauthorised caller would
 * confirm the endpoint exists and behaves; a plain 404 does not.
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

  const user = await getCurrentUser();
  if (!user || !user.isAdmin) return notFound();

  const result = await exportPayoutBatchCsv({ batchId: id, actorId: user.id });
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
