import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarClock, ExternalLink } from "lucide-react";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Empty, Notice, Panel, Pill, Row, Rows } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import { requireUser } from "@/lib/session";
import { gigsFor, profileForUser } from "@/lib/teacher-queries";

export const metadata: Metadata = {
  title: "Overview",
  robots: { index: false, follow: false },
};

/**
 * Where a teacher lands.
 *
 * Two panels and one honest note. The note matters more than it looks: the
 * profile is public from today and booking is not, and a teacher who assumes
 * otherwise will sit waiting for a request that cannot be made yet.
 */
export default async function TeacherDashboardPage() {
  const user = await requireUser("/teacher");
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  const gigs = await gigsFor(profile.id);
  const live = gigs.filter((gig) => gig.status === "live").length;
  const drafts = gigs.length - live;

  const firstName = profile.displayName.split(/\s+/)[0] || profile.displayName;
  const approvedOn = profile.verifiedAt
    ? profile.verifiedAt.toLocaleDateString("en-NZ", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : null;

  return (
    <div className="grid gap-6">
      <Reveal>
        <p className="max-w-2xl text-[1.0625rem] leading-relaxed text-ink-500">
          Welcome back, {firstName}. Everything students see about you lives on these three pages.
        </p>
      </Reveal>

      <div className="grid gap-6 lg:grid-cols-2">
        <Reveal className="h-full" delay={0.06}>
          <Panel title="Your profile" className="flex h-full flex-col">
            <Rows>
              <Row
                label="Visible to students"
                value={
                  profile.isLive ? (
                    <Pill tone="ok">Live</Pill>
                  ) : (
                    <Pill tone="muted">Hidden for now</Pill>
                  )
                }
              />
              <Row
                label="Public page"
                value={
                  profile.isLive ? (
                    <Link
                      href={`/teachers/${profile.slug}`}
                      className="inline-flex items-center gap-1.5 font-semibold text-brand-700 underline-offset-4 transition-colors hover:text-brand-600 hover:underline"
                    >
                      /teachers/{profile.slug}
                      <ExternalLink className="size-3.5" />
                    </Link>
                  ) : (
                    <span className="text-ink-500">Not showing yet</span>
                  )
                }
              />
              <Row
                label="Subjects"
                value={
                  profile.subjects.length > 0 ? profile.subjects.join(", ") : "None chosen yet"
                }
              />
              <Row label="Photo" value={profile.photoPath ? "Added" : "Not added yet"} />
              {approvedOn ? <Row label="Approved" value={approvedOn} /> : null}
            </Rows>

            <div className="mt-6 pt-1">
              <ButtonLink href="/teacher/profile" variant="outline" size="sm">
                Open your profile <Arrow />
              </ButtonLink>
            </div>
          </Panel>
        </Reveal>

        <Reveal className="h-full" delay={0.12}>
          <Panel title="Your lessons" className="flex h-full flex-col">
            {gigs.length === 0 ? (
              <Empty>
                You have not written a lesson yet. A lesson is the thing a student picks: a title, a
                length, and your price in each currency.
              </Empty>
            ) : (
              <Rows>
                <Row label="Lessons written" value={gigs.length} />
                <Row
                  label="Live on your profile"
                  value={
                    live > 0 ? (
                      <Pill tone="ok">
                        {live} of {gigs.length}
                      </Pill>
                    ) : (
                      <Pill tone="muted">None yet</Pill>
                    )
                  }
                />
                <Row label="Still in draft" value={drafts} />
              </Rows>
            )}

            <div className="mt-6 pt-1">
              <ButtonLink href="/teacher/gigs" size="sm">
                {gigs.length === 0 ? "Write your first lesson" : "Manage your lessons"} <Arrow />
              </ButtonLink>
            </div>
          </Panel>
        </Reveal>
      </div>

      <Reveal delay={0.18}>
        <Notice tone="info" icon={CalendarClock} title="Booking and payments are not open yet">
          Your profile and your live lessons are public from today, so students can find you, read
          what you teach and see your price in their own currency. Taking a booking and paying for
          it arrives in the next release. Until then nobody can reserve a time with you, and you do
          not need to hold any slots open. We will email you the day it switches on.
        </Notice>
      </Reveal>
    </div>
  );
}
