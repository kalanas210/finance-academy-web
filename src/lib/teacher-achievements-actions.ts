"use server";

import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { requireDb } from "@/lib/db";
import { teacherAchievements, teacherProfiles } from "@/lib/db/schema";
import { requireAdmin } from "@/lib/admin-session";
import { isUuid } from "@/lib/teacher-queries";

export type AchievementActionState = {
  error?: string;
  fieldErrors?: Record<string, string>;
  ok?: string;
};

const DECISIONS = {
  approved: {
    reviewStatus: "approved",
    action: "teacher.achievement.approved",
    ok: "Achievement approved and published.",
  },
  rejected: {
    reviewStatus: "rejected",
    action: "teacher.achievement.rejected",
    ok: "Achievement rejected. The teacher can edit and resubmit it.",
  },
} as const;

function field(form: FormData, name: string) {
  const value = form.get(name);
  return typeof value === "string" ? value.trim() : "";
}

/** The only admin transition for achievement moderation. */
export async function decideAchievementAction(
  _prev: AchievementActionState,
  form: FormData,
): Promise<AchievementActionState> {
  const admin = await requireAdmin("/admin");
  const db = requireDb();

  const achievementId = field(form, "achievementId");
  const decision = field(form, "decision");
  const reviewNotes = field(form, "reviewNotes");

  if (!isUuid(achievementId) || !Object.hasOwn(DECISIONS, decision)) {
    return { error: "That is not a decision we recognise." };
  }
  if (reviewNotes.length > 2000) {
    return { fieldErrors: { reviewNotes: "Keep the review note to 2,000 characters." } };
  }
  if (decision === "rejected" && !reviewNotes) {
    return {
      fieldErrors: {
        reviewNotes: "Please explain what the teacher needs to change.",
      },
    };
  }

  const target = DECISIONS[decision as keyof typeof DECISIONS];
  const now = new Date();
  const [moved] = await db
    .update(teacherAchievements)
    .set({
      reviewStatus: target.reviewStatus,
      reviewNotes: reviewNotes || null,
      reviewedBy: admin.id,
      reviewedAt: now,
      publishedAt: decision === "approved" ? now : null,
    })
    .where(
      and(
        eq(teacherAchievements.id, achievementId),
        eq(teacherAchievements.reviewStatus, "pending"),
      ),
    )
    .returning({ teacherProfileId: teacherAchievements.teacherProfileId });

  if (!moved) {
    return { error: "Someone has already decided this achievement, or it no longer exists." };
  }

  const [profile] = await db
    .select({ slug: teacherProfiles.slug })
    .from(teacherProfiles)
    .where(eq(teacherProfiles.id, moved.teacherProfileId))
    .limit(1);

  await audit({
    actor: { kind: "admin", id: admin.id },
    action: target.action,
    entityType: "teacher_achievement",
    entityId: achievementId,
    detail: {
      teacherProfileId: moved.teacherProfileId,
      decision,
      reviewNotes: reviewNotes || null,
    },
  });

  revalidatePath("/admin/teachers");
  revalidatePath(`/admin/teachers/${moved.teacherProfileId}`);
  revalidatePath("/teacher/profile");
  revalidatePath("/teachers");
  if (profile?.slug) revalidatePath(`/teachers/${profile.slug}`);

  return { ok: target.ok };
}
