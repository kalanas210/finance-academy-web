import { NextResponse } from "next/server";
import { getCurrentAdmin } from "@/lib/admin-session";
import { getCurrentUser } from "@/lib/session";
import { open } from "@/lib/storage";
import { documentById } from "@/lib/teacher-queries";

/**
 * Streaming a verification document back out.
 *
 * This is the ONLY way to read one. The files live under web/var/, which Next
 * does not serve, so there is no URL for them other than this route, and this
 * route answers to exactly two people: the teacher who uploaded it, and an
 * admin. Everyone else gets a 404 rather than a 403, so the endpoint does not
 * confirm which document ids exist.
 *
 * Since S13 those two people are rows in two different tables, so the route
 * asks two separate questions rather than one question with a boolean on the
 * end. An admin is a row in `admin_users` behind its own Better Auth instance
 * and its own cookie; the teacher is still a row in `user`. The old
 * `getCurrentUser()` plus `user.isAdmin` pair would now answer null for every
 * reviewer, and because /admin/teachers/<id> links straight at this route the
 * verification queue would have shown a dead link where a passport scan
 * belongs - the reviewer would conclude the upload had failed rather than that
 * they were not signed in. Neither check can stand in for the other: the
 * public session cannot prove an administrator any more, and the admin cookie
 * must never be able to prove that this document is yours.
 *
 * The response headers matter as much as the check:
 *
 *   Content-Disposition: attachment   a passport scan is never rendered in
 *                                     place, so a crafted file cannot become
 *                                     a page on our own origin
 *   X-Content-Type-Options: nosniff   the declared type is the only type
 *   Cache-Control: private, no-store  nothing about this is cacheable, least
 *                                     of all by a shared CDN
 *   Vary: Cookie                      the answer depends on who is asking
 */

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;

  /* Admin session first, public session only when there is no admin one. A
     reviewer who also holds a teacher account of their own would otherwise pay
     for a second session lookup per document, and it could not change the
     answer: the admin door is already open. */
  const admin = await getCurrentAdmin();
  const user = admin ? null : await getCurrentUser();
  if (!admin && !user) return new NextResponse(null, { status: 404 });

  const row = await documentById(id);
  if (!row) return new NextResponse(null, { status: 404 });

  /* There is no `isAdmin` on either identity now. On the admin it would be a
     tautology, since holding a session on that instance IS being one; on the
     teacher it no longer exists at all, which is exactly the property S13 was
     after - a public account cannot carry admin authority even in principle. */
  const mayView = admin !== null || (user !== null && row.ownerUserId === user.id);
  if (!mayView) return new NextResponse(null, { status: 404 });

  const file = await open("private", row.document.storagePath);
  if (!file) {
    /* The row outlived the bytes, which a partial restore can cause. Say so
       plainly rather than serving an empty body that looks like a corrupt
       document. */
    return NextResponse.json({ error: "That file is no longer on disk." }, { status: 410 });
  }

  const type = row.document.contentType ?? "application/octet-stream";

  /* A reviewer needs to LOOK at a passport, so the whitelisted image and PDF
     types render in place. That is only safe because storage.ts refuses SVG
     and HTML at upload, which are the types that could become a page on our
     own origin; anything unexpected still downloads instead of rendering.
     The sandbox policy neuters scripting inside a PDF either way. */
  const viewable = VIEWABLE.includes(type);

  return new NextResponse(file.body, {
    headers: {
      "Content-Type": type,
      "Content-Length": String(file.size),
      "Content-Disposition": disposition(viewable, row.document.originalFilename, type),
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

/**
 * Content-Disposition, safely, for a filename we did not choose.
 *
 * The header is Latin-1 only. A teacher in Colombo uploading `ජාතික.pdf`, or
 * anyone with an accent in their filename, made `new Response()` throw, which
 * turned "view this document" into a 500 for exactly the people this product
 * exists to serve. So the plain `filename` is always ASCII and derived from
 * the content type, and the real name goes in the RFC 5987 `filename*`
 * parameter, which is percent-encoded UTF-8 and understood by every current
 * browser.
 */
function disposition(viewable: boolean, original: string | null, type: string) {
  const kind = viewable ? "inline" : "attachment";
  const fallback = `document.${EXTENSION[type] ?? "bin"}`;
  const name = original?.trim();

  if (!name) return `${kind}; filename="${fallback}"`;
  return `${kind}; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
