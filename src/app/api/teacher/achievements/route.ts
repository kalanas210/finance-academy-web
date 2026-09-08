import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { requireDb, type DbTx } from "@/lib/db";
import { teacherAchievements, teacherProfiles } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/session";
import { checkUpload, MAX_PHOTO_BYTES, PHOTO_TYPES, put, remove } from "@/lib/storage";
import { profileForUser, isUuid } from "@/lib/teacher-queries";

const MAX_ACHIEVEMENTS = 8;
const TITLE_MAX = 120;
const ISSUER_MAX = 120;
const DESCRIPTION_MAX = 500;
const MIN_YEAR = 1900;

class RequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function text(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

function validateMetadata(form: FormData) {
  const title = text(form, "title");
  const issuer = text(form, "issuer");
  const yearInput = text(form, "year");
  const description = text(form, "description");

  if (!title) throw new RequestError("Please add a title for this achievement.", 400);
  if (title.length > TITLE_MAX) {
    throw new RequestError(`Keep the title to ${TITLE_MAX} characters.`, 400);
  }
  if (issuer.length > ISSUER_MAX) {
    throw new RequestError(`Keep the issuer to ${ISSUER_MAX} characters.`, 400);
  }
  if (description.length > DESCRIPTION_MAX) {
    throw new RequestError(`Keep the description to ${DESCRIPTION_MAX} characters.`, 400);
  }

  let year: number | null = null;
  if (yearInput) {
    const currentYear = new Date().getUTCFullYear();
    if (!/^\d{4}$/.test(yearInput)) {
      throw new RequestError("Enter the year as four digits.", 400);
    }
    year = Number(yearInput);
    if (year < MIN_YEAR || year > currentYear) {
      throw new RequestError(`Enter a year from ${MIN_YEAR} to ${currentYear}.`, 400);
    }
  }

  return {
    title,
    issuer: issuer || null,
    year,
    description: description || null,
  };
}

function optionalImage(form: FormData): File | null {
  const value = form.get("file");
  if (value === null || value === "") return null;
  if (!(value instanceof File)) throw new RequestError("Please choose an image file.", 400);
  if (value.size === 0 && !value.name) return null;

  const check = checkUpload(value, { accept: PHOTO_TYPES, maxBytes: MAX_PHOTO_BYTES });
  if (!check.ok) throw new RequestError(check.message, 400);
  return value;
}

async function lockAchievementList(tx: DbTx, profileId: string) {
  const key = `teacher-achievements:${profileId}`;
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`);
}

/**
 * Create an achievement, or edit/replace an existing one.
 *
 * Images stay in private storage. Approval controls the guarded GET route,
 * rather than moving bytes between storage areas.
 */
export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });

  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") {
    return NextResponse.json(
      { error: "Only approved teachers can add public achievements." },
      { status: 403 },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json({ error: "That upload could not be read." }, { status: 400 });
  }

  let metadata: ReturnType<typeof validateMetadata>;
  let file: File | null;
  try {
    metadata = validateMetadata(form);
    file = optionalImage(form);
  } catch (error) {
    if (error instanceof RequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    throw error;
  }

  const achievementId = text(form, "achievementId");
  const editing = Boolean(achievementId);
  if (editing && !isUuid(achievementId)) {
    return NextResponse.json({ error: "That achievement does not exist." }, { status: 404 });
  }
  if (!editing && !file) {
    return NextResponse.json({ error: "Please choose an image of the achievement." }, { status: 400 });
  }

  let stored: Awaited<ReturnType<typeof put>> | null = null;
  try {
    if (file) {
      stored = await put({ area: "private", prefix: "teacher-achievements", file });
    }
  } catch (error) {
    console.error("[teacher-achievements] failed to store image", error);
    return NextResponse.json({ error: "That image could not be stored. Please try again." }, { status: 500 });
  }

  const db = requireDb();
  let result: { id: string; displacedPath: string | null };

  try {
    result = await db.transaction(async (tx) => {
      await lockAchievementList(tx, profile.id);

      const [currentProfile] = await tx
        .select({
          id: teacherProfiles.id,
          userId: teacherProfiles.userId,
          status: teacherProfiles.status,
        })
        .from(teacherProfiles)
        .where(eq(teacherProfiles.id, profile.id))
        .limit(1);

      if (
        !currentProfile ||
        currentProfile.userId !== user.id ||
        currentProfile.status !== "approved"
      ) {
        throw new RequestError("Only approved teachers can add public achievements.", 403);
      }

      if (editing) {
        const [existing] = await tx
          .select({
            id: teacherAchievements.id,
            storagePath: teacherAchievements.storagePath,
            reviewStatus: teacherAchievements.reviewStatus,
          })
          .from(teacherAchievements)
          .where(
            and(
              eq(teacherAchievements.id, achievementId),
              eq(teacherAchievements.teacherProfileId, profile.id),
            ),
          )
          .limit(1);

        if (!existing) throw new RequestError("That achievement does not exist.", 404);

        const [updated] = await tx
          .update(teacherAchievements)
          .set({
            ...metadata,
            ...(stored
              ? {
                  storagePath: stored.key,
                  originalFilename: stored.originalFilename.slice(0, 200),
                  contentType: stored.contentType,
                  byteSize: stored.size,
                }
              : {}),
            reviewStatus: "pending",
            reviewNotes: null,
            reviewedBy: null,
            reviewedAt: null,
            publishedAt: null,
          })
          .where(
            and(
              eq(teacherAchievements.id, achievementId),
              eq(teacherAchievements.teacherProfileId, profile.id),
              eq(teacherAchievements.reviewStatus, existing.reviewStatus),
            ),
          )
          .returning({ id: teacherAchievements.id });

        if (!updated) {
          throw new RequestError(
            "This achievement changed while you were editing it. Please refresh and try again.",
            409,
          );
        }

        return {
          id: updated.id,
          displacedPath: stored ? existing.storagePath : null,
        };
      }

      const [countRow] = await tx
        .select({ count: sql<number>`count(*)::int` })
        .from(teacherAchievements)
        .where(eq(teacherAchievements.teacherProfileId, profile.id));

      if ((countRow?.count ?? 0) >= MAX_ACHIEVEMENTS) {
        throw new RequestError(
          `You can add up to ${MAX_ACHIEVEMENTS} achievements. Delete one before adding another.`,
          409,
        );
      }

      const [sortRow] = await tx
        .select({ next: sql<number>`coalesce(max(${teacherAchievements.sortOrder}), -1)::int + 1` })
        .from(teacherAchievements)
        .where(eq(teacherAchievements.teacherProfileId, profile.id));

      if (!stored) throw new RequestError("Please choose an image of the achievement.", 400);

      const [inserted] = await tx
        .insert(teacherAchievements)
        .values({
          teacherProfileId: profile.id,
          ...metadata,
          storagePath: stored.key,
          originalFilename: stored.originalFilename.slice(0, 200),
          contentType: stored.contentType,
          byteSize: stored.size,
          sortOrder: sortRow?.next ?? 0,
          reviewStatus: "pending",
        })
        .returning({ id: teacherAchievements.id });

      return { id: inserted.id, displacedPath: null };
    });
  } catch (error) {
    if (stored) await remove("private", stored.key);
    if (error instanceof RequestError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("[teacher-achievements] failed to save achievement", error);
    return NextResponse.json(
      { error: "That achievement could not be saved. Please try again." },
      { status: 500 },
    );
  }

  if (result.displacedPath && result.displacedPath !== stored?.key) {
    await remove("private", result.displacedPath);
  }

  await audit({
    /* The teacher, so `kind: "user"`. `getCurrentUser()` reads the PUBLIC
       session, and since S13 an administrator is not a row in `user` at all,
       so this id can only ever resolve there. Saying "admin" would point a
       later reviewer at `admin_users`, where it matches nothing, and would
       read as the platform having written a teacher's own public claim about
       their qualifications on their behalf. */
    actor: { kind: "user", id: user.id },
    action: editing ? "teacher.achievement.updated" : "teacher.achievement.submitted",
    entityType: "teacher_achievement",
    entityId: result.id,
    detail: { teacherProfileId: profile.id, imageReplaced: editing && Boolean(stored) },
  });

  revalidatePath("/teacher/profile");
  revalidatePath("/admin/teachers");
  revalidatePath(`/admin/teachers/${profile.id}`);
  revalidatePath("/teachers");
  revalidatePath(`/teachers/${profile.slug}`);

  return NextResponse.json({ ok: true, id: result.id, reviewStatus: "pending" });
}
