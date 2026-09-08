import { NextResponse } from "next/server";

import { getCurrentAdmin } from "@/lib/admin-session";
import { slipById } from "@/lib/bank-transfer-queries";
import { getCurrentUser } from "@/lib/session";
import { open } from "@/lib/storage";

/**
 * Streaming a bank-transfer slip back out.
 *
 * Byte-for-byte the same header set and 404-not-403 discipline as
 * `api/teacher/documents/[id]/route.ts`: the files live under `web/var/`,
 * which Next does not serve, so this route is the only way to read one, and
 * it answers to exactly two people - the student who uploaded it, and an
 * admin. Everyone else gets a 404 rather than a 403, so the endpoint does
 * not confirm which slip ids exist.
 *
 * Since S13 those two people hold two different kinds of session, so the route
 * asks two different questions. An administrator is a row in `admin_users`
 * behind its own Better Auth instance and its own cookie; a student is still a
 * row in `user`. The single `getCurrentUser()` plus `user.isAdmin` test that
 * used to cover both would now answer null for every admin, and since the
 * reviewer reaches a slip through a link on /admin/payments/transfers/<id>,
 * the whole approval queue would have shown a dead link instead of the
 * photograph an admin is meant to check the payment against. Collapsing the
 * two back into one check is not available in either direction: the public
 * session can no longer prove an administrator, and the admin cookie must
 * never be allowed to prove ownership of a student's own row.
 */

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;

  /* The admin session first, and the public one only if there is no admin -
     an admin who also holds a student account of their own would otherwise pay
     for a second session lookup on every image the queue renders, and the
     answer could not change: the admin door is already open. */
  const admin = await getCurrentAdmin();
  const user = admin ? null : await getCurrentUser();
  if (!admin && !user) return new NextResponse(null, { status: 404 });

  const row = await slipById(id);
  if (!row) return new NextResponse(null, { status: 404 });

  /* No `isAdmin` on either side any more. On the admin it would be a tautology
     - holding a session on that instance IS being an administrator - and on
     the student it is gone from the session type outright, which is the point:
     a public account can no longer carry admin authority even in principle. */
  const mayView = admin !== null || (user !== null && row.studentId === user.id);
  if (!mayView) return new NextResponse(null, { status: 404 });

  const file = await open("private", row.slip.storagePath);
  if (!file) {
    return NextResponse.json({ error: "That file is no longer on disk." }, { status: 410 });
  }

  const type = row.slip.contentType ?? "application/octet-stream";
  const viewable = VIEWABLE.includes(type);

  return new NextResponse(file.body, {
    headers: {
      "Content-Type": type,
      "Content-Length": String(file.size),
      "Content-Disposition": disposition(viewable, row.slip.originalFilename, type),
      "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:",
      "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      Vary: "Cookie",
    },
  });
}

const VIEWABLE = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

const EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "application/pdf": "pdf",
};

/** Content-Disposition, safely, for a filename we did not choose. Byte-for-
    byte the same reasoning as `api/teacher/documents/[id]/route.ts`'s own
    copy: the header is Latin-1 only, so the plain `filename` is always ASCII
    and the real name travels in the RFC 5987 `filename*` parameter. */
function disposition(viewable: boolean, original: string | null, type: string) {
  const kind = viewable ? "inline" : "attachment";
  const fallback = `slip.${EXTENSION[type] ?? "bin"}`;
  const name = original?.trim();

  if (!name) return `${kind}; filename="${fallback}"`;
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
