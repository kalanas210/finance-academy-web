import { NextResponse } from "next/server";

import { submitBankTransferSlip } from "@/lib/booking/bank-transfer-order";
import { getCurrentUser } from "@/lib/session";
import { checkUpload, DOCUMENT_TYPES, MAX_DOCUMENT_BYTES, put, remove } from "@/lib/storage";
import { isUuid } from "@/lib/teacher-queries";

/**
 * Uploading a bank-transfer slip.
 *
 * A Route Handler rather than a Server Action, for the exact reason
 * `api/teacher/documents/route.ts` already is one: a photograph or a PDF of
 * a bank receipt routinely runs past the 1MB body limit a Server Action
 * carries, and raising that limit would raise it for every action in the
 * app.
 *
 * The body carries either `courseId` + `hours` (+ optional `comment`) for a
 * brand new bank-transfer order, or `orderId` alone for a re-upload against
 * one an admin has already rejected - never both, and `submitBankTransferSlip`
 * is the only place either shape does anything: this handler only reads the
 * request and maps a refusal onto a status code.
 */

type UploadErrorResponse = { error: string };

function refuse(body: UploadErrorResponse, status: number) {
  return NextResponse.json(body, { status });
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return refuse({ error: "Please sign in first." }, 401);
  }

  const form = await request.formData();
  const file = form.get("file");
  const orderId = String(form.get("orderId") ?? "").trim();
  const courseId = String(form.get("courseId") ?? "").trim();
  const hoursRaw = form.get("hours");
  const hours = typeof hoursRaw === "string" ? Number(hoursRaw) : NaN;
  const comment = String(form.get("comment") ?? "").trim();

  if (!(file instanceof File)) {
    return refuse({ error: "Please choose a file." }, 400);
  }

  const check = checkUpload(file, { accept: DOCUMENT_TYPES, maxBytes: MAX_DOCUMENT_BYTES });
  if (!check.ok) return refuse({ error: check.message }, 400);

  const target = orderId
    ? { kind: "reupload" as const, orderId }
    : { kind: "new" as const, courseId, hours, comment: comment || undefined };

  if (target.kind === "reupload" && !isUuid(target.orderId)) {
    return refuse({ error: "That order could not be found." }, 404);
  }
  if (target.kind === "new" && (!target.courseId || !isUuid(target.courseId))) {
    return refuse({ error: "Please choose a course before continuing." }, 400);
  }
  if (target.kind === "new" && !Number.isFinite(target.hours)) {
    return refuse({ error: "Please choose how many hours you would like." }, 400);
  }

  const stored = await put({ area: "private", prefix: "bank-transfer-slips", file });

  const result = await submitBankTransferSlip({
    user,
    target,
    slip: {
      storagePath: stored.key,
      originalFilename: stored.originalFilename.slice(0, 200),
      contentType: stored.contentType,
      byteSize: stored.size,
    },
  });

  if (!result.ok) {
    /* The file is already written to disk; a refused submission must not
       leave it orphaned there. */
    await remove("private", stored.key);
    return refuse({ error: result.message }, result.httpStatus);
  }

  return NextResponse.json({ ok: true, reference: result.reference });
}
