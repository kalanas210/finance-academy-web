import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ProfileEditor } from "@/components/teachers/profile-editor";
import { requireUser } from "@/lib/session";
import { profileForUser } from "@/lib/teacher-queries";

export const metadata: Metadata = {
  title: "Your profile",
  robots: { index: false, follow: false },
};

export default async function TeacherProfilePage() {
  const user = await requireUser("/teacher/profile");
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  /* Picked field by field rather than handed over whole. `adminNotes` and
     `reviewNote` are the reviewers' own writing and have no business in a
     client bundle's props. */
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
    />
  );
}
