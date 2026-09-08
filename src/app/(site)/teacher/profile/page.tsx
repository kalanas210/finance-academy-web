import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ProfileEditor } from "@/components/teachers/profile-editor";
import { requireUser } from "@/lib/session";
import { achievementsForOwner } from "@/lib/teacher-achievements-queries";
import { profileForUser } from "@/lib/teacher-queries";

export const metadata: Metadata = {
  title: "Your profile",
  robots: { index: false, follow: false },
};

export default async function TeacherProfilePage() {
  const user = await requireUser("/teacher/profile");
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");
  const achievements = await achievementsForOwner(profile.id);

  /* Picked field by field rather than handed over whole. `adminNotes` and
     `reviewNote` are the reviewers' own writing and have no business in a
     client bundle's props. Achievement assets remain behind their gated route,
     and only public metadata plus the owner's review feedback crosses over. */
  return (
    <ProfileEditor
      profile={{
        slug: profile.slug,
        displayName: profile.displayName,
        headline: profile.headline,
        bio: profile.bio,
        photoPath: profile.photoPath,
        introVideoUrl: profile.introVideoUrl,
        subjects: profile.subjects,
        curricula: profile.curricula,
        languages: profile.languages,
        country: profile.country,
        timezone: profile.timezone,
        isLive: profile.isLive,
      }}
      achievements={achievements.map((item) => ({
        id: item.id,
        title: item.title,
        issuer: item.issuer,
        year: item.year,
        description: item.description,
        reviewStatus: item.reviewStatus,
        reviewNotes: item.reviewNotes,
        createdAt: item.createdAt.toISOString(),
        publishedAt: item.publishedAt?.toISOString() ?? null,
      }))}
    />
  );
}
