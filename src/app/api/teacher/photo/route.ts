import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { requireDb } from "@/lib/db";
import { teacherProfiles } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/session";
import { checkUpload, MAX_PHOTO_BYTES, PHOTO_TYPES, put, remove } from "@/lib/storage";
import { profileForUser } from "@/lib/teacher-queries";
import { isEditable, type TeacherStatus } from "@/lib/teachers";

/**
 * The teacher's profile photo.
 *
 * Public content, so it goes to the public storage area and is served by a
 * plain route with a long cache. It must never land beside the verification
 * documents: those are private, and one misrouted write is all it would take
 * to publish somebody's passport.
 */

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });

  const profile = await profileForUser(user.id);
  if (!profile) return NextResponse.json({ error: "Start an application first." }, { status: 404 });

  /* A photo is public content served from our own origin, so the route has to
     be narrower than "anyone with a profile row". An application still being
     written, or one already turned down, has no business publishing images
     here. */
  if (!isEditable(profile.status as TeacherStatus) && profile.status !== "approved") {
    return NextResponse.json(
      { error: "Your photo can be changed while your application is open, or once it is approved." },
      { status: 409 },
    );
  }

  const form = await request.formData();
  const file = form.get("file");

  if (!(file instanceof File)) {
    return NextResponse.json({ error: "Please choose a photo." }, { status: 400 });
  }

  const check = checkUpload(file, { accept: PHOTO_TYPES, maxBytes: MAX_PHOTO_BYTES });
  if (!check.ok) return NextResponse.json({ error: check.message }, { status: 400 });

  const stored = await put({ area: "public", prefix: "profiles", file });

  const db = requireDb();
  await db
    .update(teacherProfiles)
    .set({ photoPath: stored.key })
    .where(eq(teacherProfiles.id, profile.id));

  if (profile.photoPath) await remove("public", profile.photoPath);

  return NextResponse.json({ ok: true, path: stored.key });
}
