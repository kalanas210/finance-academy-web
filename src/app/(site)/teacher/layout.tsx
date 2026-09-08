import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { StatusPill } from "@/components/teachers/status-pill";
import { TeacherNav } from "@/components/teachers/teacher-nav";
import { unreadTotalForTeacher } from "@/lib/chat/queries";
import { requireUser } from "@/lib/session";
import { profileForUser } from "@/lib/teacher-queries";
import type { TeacherStatus } from "@/lib/teachers";

/**
 * The approved teacher's portal.
 *
 * The gate lives here rather than on each page, because a layout runs before
 * any of its children render and there is no route under /teacher that an
 * unapproved applicant should reach. They belong in the application flow,
 * which is where they get sent.
 *
 * Two queries, deliberately. A layout re-runs for every child route, so
 * anything added here is paid for on the dashboard, the profile and the gig
 * editor alike. The pages fetch their own data.
 *
 * The second one is the unread count, and it is a knowing exception. A badge
 * that only appeared on the messages page would be a badge nobody ever sees,
 * because the point of it is to pull a teacher towards a page they are not on.
 * It is one indexed count over this teacher's own conversations, it runs after
 * the gate so an unapproved applicant never pays for it, and it is the only
 * thing S6 adds to a file whose own comment warns against adding to it.
 */

export const metadata: Metadata = {
  title: { default: "Teaching", template: "%s · Teaching" },
  robots: { index: false, follow: false },
};

export default async function TeacherLayout({ children }: { children: ReactNode }) {
  const user = await requireUser("/teacher");
  const profile = await profileForUser(user.id);

  /* redirect() throws to unwind the render, so it stays out of any try. */
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  const unread = await unreadTotalForTeacher(profile.id);

  return (
    <>
      <section className="relative overflow-hidden border-b border-line bg-canvas-2 pt-[100px] lg:pt-[120px]">
        <div className="bg-dots absolute inset-0 opacity-60" />
        <div className="absolute inset-0 bg-[linear-gradient(90deg,var(--color-canvas-2)_20%,rgba(243,241,226,.3)_75%)]" />

        <div className="container-site relative">
          <p className="eyebrow">Teaching</p>

          <div className="mt-4 flex flex-wrap items-end justify-between gap-x-8 gap-y-4">
            <div>
              <h1 className="text-[clamp(1.6rem,6vw,2rem)] sm:text-[clamp(2rem,3.6vw,2.75rem)]">
                {profile.displayName}
              </h1>
              <p className="mt-4 max-w-2xl text-[1.0625rem] leading-relaxed text-ink-500">
                Your public profile and the lessons students can find you for.
              </p>
            </div>
            <div className="pb-1">
              <StatusPill status={profile.status as TeacherStatus} />
            </div>
          </div>

          <TeacherNav className="mt-8" unread={unread} />
        </div>
      </section>

      <div className="container-site py-10 lg:py-14">{children}</div>
    </>
  );
}
