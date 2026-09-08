import "server-only";

import { and, asc, eq, sql } from "drizzle-orm";

import { getDb } from "@/lib/db";
import {
  teacherAchievements,
  teacherProfiles,
  type TeacherAchievement,
} from "@/lib/db/schema";
import { isUuid } from "@/lib/teacher-queries";

/**
 * Achievement reads are kept separate from verification-document reads.
 * Even owner and admin lists omit `storagePath`; callers use the guarded
 * asset route and identify an image only by the achievement id.
 */

const listColumns = {
  id: teacherAchievements.id,
  teacherProfileId: teacherAchievements.teacherProfileId,
  title: teacherAchievements.title,
  issuer: teacherAchievements.issuer,
  year: teacherAchievements.year,
  description: teacherAchievements.description,
  sortOrder: teacherAchievements.sortOrder,
  reviewStatus: teacherAchievements.reviewStatus,
  reviewNotes: teacherAchievements.reviewNotes,
  reviewedBy: teacherAchievements.reviewedBy,
  reviewedAt: teacherAchievements.reviewedAt,
  publishedAt: teacherAchievements.publishedAt,
  createdAt: teacherAchievements.createdAt,
  updatedAt: teacherAchievements.updatedAt,
};

/** All items and review feedback visible to the owning teacher. */
export async function achievementsForOwner(profileId: string) {
  const db = getDb();
  if (!db || !isUuid(profileId)) return [];

  return db
    .select(listColumns)
    .from(teacherAchievements)
    .where(eq(teacherAchievements.teacherProfileId, profileId))
    .orderBy(asc(teacherAchievements.sortOrder), asc(teacherAchievements.createdAt));
}

/** The moderation list. Storage keys remain behind `achievementAssetById`. */
export async function achievementsForAdmin(profileId: string) {
  const db = getDb();
  if (!db || !isUuid(profileId)) return [];

  return db
    .select(listColumns)
    .from(teacherAchievements)
    .where(eq(teacherAchievements.teacherProfileId, profileId))
    .orderBy(asc(teacherAchievements.sortOrder), asc(teacherAchievements.createdAt));
}

/**
 * Public profile metadata. The teacher visibility check is repeated here,
 * rather than relying on the caller having fetched the profile correctly.
 */
export async function approvedAchievementsForProfile(profileId: string) {
  const db = getDb();
  if (!db || !isUuid(profileId)) return [];

  return db
    .select({
      id: teacherAchievements.id,
      teacherProfileId: teacherAchievements.teacherProfileId,
      title: teacherAchievements.title,
      issuer: teacherAchievements.issuer,
      year: teacherAchievements.year,
      description: teacherAchievements.description,
      sortOrder: teacherAchievements.sortOrder,
      publishedAt: teacherAchievements.publishedAt,
    })
    .from(teacherAchievements)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, teacherAchievements.teacherProfileId))
    .where(
      and(
        eq(teacherAchievements.teacherProfileId, profileId),
        eq(teacherAchievements.reviewStatus, "approved"),
        eq(teacherProfiles.status, "approved"),
        eq(teacherProfiles.isLive, true),
      ),
    )
    .orderBy(asc(teacherAchievements.sortOrder), asc(teacherAchievements.createdAt));
}

export type AchievementAsset = {
  id: string;
  teacherProfileId: string;
  storagePath: string;
  originalFilename: string | null;
  contentType: string | null;
  byteSize: number | null;
  reviewStatus: TeacherAchievement["reviewStatus"];
  ownerUserId: string;
  teacherStatus: "draft" | "submitted" | "under_review" | "needs_info" | "approved" | "rejected";
  teacherIsLive: boolean;
  teacherSlug: string;
};

/** Private storage facts plus the complete authorization context for GET/DELETE. */
export async function achievementAssetById(id: string): Promise<AchievementAsset | null> {
  const db = getDb();
  if (!db || !isUuid(id)) return null;

  const [row] = await db
    .select({
      id: teacherAchievements.id,
      teacherProfileId: teacherAchievements.teacherProfileId,
      storagePath: teacherAchievements.storagePath,
      originalFilename: teacherAchievements.originalFilename,
      contentType: teacherAchievements.contentType,
      byteSize: teacherAchievements.byteSize,
      reviewStatus: teacherAchievements.reviewStatus,
      ownerUserId: teacherProfiles.userId,
      teacherStatus: teacherProfiles.status,
      teacherIsLive: teacherProfiles.isLive,
      teacherSlug: teacherProfiles.slug,
    })
    .from(teacherAchievements)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, teacherAchievements.teacherProfileId))
    .where(eq(teacherAchievements.id, id))
    .limit(1);

  return row ?? null;
}

export type PendingAchievementCount = {
  teacherProfileId: string;
  displayName: string;
  count: number;
};

/** Per-teacher counts for an admin moderation queue or badge. */
export async function pendingAchievementCounts(): Promise<PendingAchievementCount[]> {
  const db = getDb();
  if (!db) return [];

  return db
    .select({
      teacherProfileId: teacherAchievements.teacherProfileId,
      displayName: teacherProfiles.displayName,
      count: sql<number>`count(*)::int`,
    })
    .from(teacherAchievements)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, teacherAchievements.teacherProfileId))
    .where(eq(teacherAchievements.reviewStatus, "pending"))
    .groupBy(teacherAchievements.teacherProfileId, teacherProfiles.displayName)
    .orderBy(asc(teacherProfiles.displayName));
}
