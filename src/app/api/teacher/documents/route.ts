import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { requireDb } from "@/lib/db";
import { teacherDocuments } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/session";
import { checkUpload, DOCUMENT_TYPES, MAX_DOCUMENT_BYTES, put, remove } from "@/lib/storage";
import { profileForUser } from "@/lib/teacher-queries";
import { allowedDocuments, documentSpec, isEditable, type DocumentKind, type TeacherStatus } from "@/lib/teachers";

/**
 * Uploading a verification document.
 *
 * A Route Handler rather than a Server Action, deliberately. Server Actions
 * cap the whole request body at 1MB by default, which a photograph of a
 * passport comfortably exceeds, and raising that limit would raise it for
 * every action in the app. A Route Handler has no framework limit, so the
 * only ceiling is the one we choose.
 *
 * It also sits outside proxy.ts's matcher (/account and /admin), which
 * matters: when the proxy runs it buffers the request body, and past its
 * 10MB default it truncates silently rather than failing. An upload route
 * must never be quietly given half a file.
 */

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  }

  const profile = await profileForUser(user.id);
  if (!profile) {
    return NextResponse.json({ error: "Start an application first." }, { status: 404 });
  }
  if (!isEditable(profile.status as TeacherStatus)) {
    return NextResponse.json(
      { error: "This application is with us for review, so it cannot be changed." },
      { status: 409 },
    );
  }

  const form = await request.formData();
  const kind = String(form.get("kind") ?? "") as DocumentKind;
  const file = form.get("file");
  const expiresAt = String(form.get("expiresAt") ?? "").trim();

  /* Only the kinds this applicant's country actually calls for. Otherwise a
     crafted request could stuff arbitrary files under any enum value. */
  if (!allowedDocuments(profile.country).includes(kind)) {
    return NextResponse.json({ error: "That is not a document we need." }, { status: 400 });
  }

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Please choose a file." }, { status: 400 });
  }

  const check = checkUpload(file, { accept: DOCUMENT_TYPES, maxBytes: MAX_DOCUMENT_BYTES });
  if (!check.ok) return NextResponse.json({ error: check.message }, { status: 400 });

  /* Documents that carry an expiry need one, because the whole reason we
     track them is so a lapsed police check can be chased. */
  const spec = documentSpec(kind);
  if (spec.expires && !/^\d{4}-\d{2}-\d{2}$/.test(expiresAt)) {
    return NextResponse.json(
      { error: "Please give the expiry date shown on the document." },
      { status: 400 },
    );
  }

  /* An expiry that has already passed is not an expiry, and a date typed as
     31 February is not a date. Both would otherwise satisfy the submit check
     and reach a reviewer looking like current paperwork. */
  if (spec.expires) {
    const parsed = new Date(`${expiresAt}T00:00:00Z`);
    const iso = Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
    if (iso !== expiresAt) {
      return NextResponse.json({ error: "That is not a real date." }, { status: 400 });
    }
    if (expiresAt <= new Date().toISOString().slice(0, 10)) {
      return NextResponse.json(
        { error: "That document has already expired. Please upload a current one." },
        { status: 400 },
      );
    }
  }

  const stored = await put({ area: "private", prefix: "teacher-documents", file });
  const db = requireDb();

  const values = {
    teacherProfileId: profile.id,
    kind,
    storagePath: stored.key,
    originalFilename: stored.originalFilename.slice(0, 200),
    contentType: stored.contentType,
    byteSize: stored.size,
    expiresAt: spec.expires ? expiresAt : null,
    reviewStatus: "pending" as const,
    reviewNotes: null,
    reviewedAt: null,
    reviewedBy: null,
  };

  /* Read first only to learn which file is about to be displaced. RETURNING
     on an upsert hands back the NEW row, so it cannot tell us that. This read
     is advisory: correctness comes from the unique index below, not from it,
     so a race here costs an orphaned file rather than a duplicate row. */
  const [previous] = await db
    .select({ storagePath: teacherDocuments.storagePath })
    .from(teacherDocuments)
    .where(
      and(eq(teacherDocuments.teacherProfileId, profile.id), eq(teacherDocuments.kind, kind)),
    )
    .limit(1);

  /* One document per kind, upserted against the unique index rather than a
     read-then-write, so two uploads racing each other cannot both insert. */
  await db
    .insert(teacherDocuments)
    .values(values)
    .onConflictDoUpdate({
      target: [teacherDocuments.teacherProfileId, teacherDocuments.kind],
      set: values,
    });

  /* Best effort. A leftover byte on disk is better than a failed upload, and
     the sweep described in INTEGRATION.md catches the rest. */
  if (previous && previous.storagePath !== stored.key) {
    await remove("private", previous.storagePath);
  }

  return NextResponse.json({ ok: true, kind });
}
