import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { and, eq, sql } from "drizzle-orm";

import { getCurrentAdmin } from "@/lib/admin-session";
import { audit } from "@/lib/audit";
import { requireDb } from "@/lib/db";
import { teacherAchievements, teacherProfiles } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/session";
import { open, remove } from "@/lib/storage";
import { achievementAssetById } from "@/lib/teacher-achievements-queries";
import { isUuid } from "@/lib/teacher-queries";

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];

/**
 * The image itself, for three different readers.
 *
 * A published item is public and needs no session at all. An unpublished one is
 * a preview, and since S13 the two people entitled to it sit in two different
 * tables: the teacher who uploaded it is a row in `user`, the moderator
 * reviewing it is a row in `admin_users` behind its own Better Auth instance
 * and its own cookie. So the preview branch asks both questions rather than
 * asking one and testing a boolean. Without the admin half, every thumbnail in
 * `achievement-moderation-panel.tsx` - which renders exactly the items that are
 * NOT publicly visible yet - would have come back 404 and the moderation queue
 * would have shown a wall of broken images to the only person who can approve
 * them.
 */
export async function GET(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const asset = await achievementAssetById(id);
  if (!asset) return new NextResponse(null, { status: 404 });

  const publiclyVisible =
    asset.reviewStatus === "approved" &&
    asset.teacherStatus === "approved" &&
    asset.teacherIsLive;
  /* Public image requests should not perform a session lookup, and there are
     two of those to avoid now rather than one. Authentication is needed only to
     preview an item that has not been published; the public session is read
     only when there is no admin one, since an admin who also holds a teacher
     account cannot get a different answer out of it. */
  const admin = publiclyVisible ? null : await getCurrentAdmin();
  const user = publiclyVisible || admin ? null : await getCurrentUser();
  /* No `isAdmin` on either identity: on the admin it would be a tautology, and
     on the public user it no longer exists, which is the point of the split. */
  const mayPreview = admin !== null || (user !== null && user.id === asset.ownerUserId);

  if (!publiclyVisible && !mayPreview) {
    return new NextResponse(null, { status: 404 });
  }

  const file = await open("private", asset.storagePath);
  if (!file) {
    return NextResponse.json({ error: "That image is no longer on disk." }, { status: 410 });
  }

  const type = asset.contentType && IMAGE_TYPES.includes(asset.contentType)
    ? asset.contentType
    : "application/octet-stream";

  return new NextResponse(file.body, {
    headers: {
      "Content-Type": type,
      "Content-Length": String(file.size),
      "Content-Disposition": disposition(type, asset.originalFilename),
      "Content-Security-Policy": "sandbox; default-src 'none'; img-src 'self' data:",
      /* An approved item keeps the same id if its owner edits and resubmits
         it. A bounded cache prevents a newly approved replacement from being
         hidden behind the previous image forever. */
      "Cache-Control": publiclyVisible
        ? "public, max-age=3600, stale-while-revalidate=86400"
        : "private, no-cache, no-store, max-age=0, must-revalidate",
      "X-Content-Type-Options": "nosniff",
      ...(publiclyVisible ? {} : { Vary: "Cookie" }),
    },
  });
}

/**
 * A teacher removing one of their own achievements.
 *
 * This handler stays on the PUBLIC session, and deliberately did not follow GET
 * onto the admin instance. `achievements-manager.tsx` is its only caller, every
 * check below is "this row belongs to the signed-in teacher", and an admin has
 * no business here at all: moderation is `decideAchievementAction`, which sets
 * a review status and takes the item off the public profile rather than
 * destroying a teacher's own file. A route may answer to both identities, as
 * GET does, but each branch has to check the one that belongs to it.
 */
export async function DELETE(_request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!isUuid(id)) return new NextResponse(null, { status: 404 });

  const user = await getCurrentUser();
  if (!user) return new NextResponse(null, { status: 404 });

  const asset = await achievementAssetById(id);
  if (
    !asset ||
    asset.ownerUserId !== user.id ||
    asset.teacherStatus !== "approved"
  ) {
    return new NextResponse(null, { status: 404 });
  }

  const db = requireDb();
  const deleted = await db.transaction(async (tx) => {
    /* The same per-profile lock POST uses. It keeps a replacement and a
       deletion from each acting on a different storagePath snapshot. */
    const key = `teacher-achievements:${asset.teacherProfileId}`;
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}::text, 0))`);

    const [row] = await tx
      .select({
        id: teacherAchievements.id,
        teacherProfileId: teacherAchievements.teacherProfileId,
        storagePath: teacherAchievements.storagePath,
        profileUserId: teacherProfiles.userId,
        profileStatus: teacherProfiles.status,
        profileSlug: teacherProfiles.slug,
      })
      .from(teacherAchievements)
      .innerJoin(teacherProfiles, eq(teacherProfiles.id, teacherAchievements.teacherProfileId))
      .where(eq(teacherAchievements.id, id))
      .limit(1);

    if (
      !row ||
      row.profileUserId !== user.id ||
      row.profileStatus !== "approved"
    ) {
      return null;
    }

    const [removedRow] = await tx
      .delete(teacherAchievements)
      .where(
        and(
          eq(teacherAchievements.id, row.id),
          eq(teacherAchievements.teacherProfileId, row.teacherProfileId),
        ),
      )
      .returning({ id: teacherAchievements.id });

    return removedRow ? row : null;
  });

  if (!deleted) return new NextResponse(null, { status: 404 });

  await remove("private", deleted.storagePath);
  await audit({
    /* A teacher, so kind "user": this id came from `getCurrentUser()` and is a
       row in `user`. `audit_log.actor_id` has carried ids from two tables since
       S13 and `actorKind` is the only thing that makes one resolvable, so
       filing a teacher's own deletion as an admin action would put a staff
       decision on the record where there was none. */
    actor: { kind: "user", id: user.id },
    action: "teacher.achievement.deleted",
    entityType: "teacher_achievement",
    entityId: deleted.id,
    detail: { teacherProfileId: deleted.teacherProfileId },
  });

  revalidatePath("/teacher/profile");
  revalidatePath("/admin/teachers");
  revalidatePath(`/admin/teachers/${deleted.teacherProfileId}`);
  revalidatePath("/teachers");
  revalidatePath(`/teachers/${deleted.profileSlug}`);

  return NextResponse.json({ ok: true, id: deleted.id });
}

const EXTENSION: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

function disposition(type: string, original: string | null) {
  const fallback = `achievement.${EXTENSION[type] ?? "bin"}`;
  const name = original?.trim();

  if (!name) return `inline; filename="${fallback}"`;
  return `inline; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}
