import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { CalendarCheck, CalendarClock, ExternalLink } from "lucide-react";
import { ReportedContentNotice } from "@/components/chat/reported-content-notice";
import { Arrow, ButtonLink } from "@/components/ui/button";
import { Empty, Notice, Panel, Pill, Row, Rows } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import { ruleRowsFor } from "@/lib/availability-queries";
import { requireUser } from "@/lib/session";
import { profileForUser } from "@/lib/teacher-queries";
import { teacherSubjectsFor } from "@/lib/teacher-subjects-queries";

export const metadata: Metadata = {
  title: "Overview",
  robots: { index: false, follow: false },
};

/** Sunday is 0 in the database and belongs at the end of a teacher's week. */
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEK_ORDER = [1, 2, 3, 4, 5, 6, 0];

/**
 * Where a teacher lands.
 *
 * Three panels and one honest note about whether an admin can actually assign
 * them a lesson. S12 retired the old "at least one live gig" condition along
 * with `gigs` itself (which courses a teacher is qualified for is now the
 * admin-assigned `teacher_subjects` fact shown in "Your subjects" below, not
 * something bookability hinges on), so the two things that have to be true are
 * a public profile and hours on the calendar. Missing either is silent
 * everywhere else, and a teacher would otherwise sit waiting to be assigned
 * something that cannot happen yet.
 */
export default async function TeacherDashboardPage() {
  const user = await requireUser("/teacher");
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  const [subjects, rules] = await Promise.all([
    teacherSubjectsFor(profile.id),
    ruleRowsFor(profile.id),
  ]);

  /* Only active windows count. A switched-off rule is a window the teacher has
     taken back, and the slot engine never sees one. */
  const active = rules.filter((rule) => rule.isActive);
  const weeklyMinutes = active.reduce((sum, rule) => sum + (rule.endMinute - rule.startMinute), 0);
  const weeklyHours = Math.round((weeklyMinutes / 60) * 10) / 10;
  const days = WEEK_ORDER.filter((weekday) => active.some((rule) => rule.weekday === weekday));

  /* S12: the old "at least one live gig" condition is gone along with `gigs`
     itself. Which courses a teacher is qualified for is now an admin-assigned
     fact (`teacher_subjects`), not something the teacher's own bookability
     hinges on, so the two conditions left are a public profile and an open
     calendar. */
  const bookable = profile.isLive && active.length > 0;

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
          Welcome back, {firstName}. Your profile, the lessons you offer and the hours you teach
          all live in this portal, and students book you from them.
        </p>
      </Reveal>

      {/* A report can name a teacher for a profile or a gig as easily as for a
          message, so it belongs on both landings. Renders nothing when there is
          nothing to say. */}
      <ReportedContentNotice userId={user.id} />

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
          <Panel title="Your subjects" className="flex h-full flex-col">
            {subjects.length === 0 ? (
              <Empty>
                An admin has not assigned you any subjects yet. Once they do, students booking
                those courses can be scheduled with you.
              </Empty>
            ) : (
              <Rows>
                {subjects.map((subject) => (
                  <Row key={subject.id} label={subject.name} value={<Pill tone="ok">Assigned</Pill>} />
                ))}
              </Rows>
            )}
          </Panel>
        </Reveal>
      </div>

      <Reveal delay={0.18}>
        <Panel title="Your availability">
          {active.length === 0 ? (
            <Empty>
              Your week is empty. Set the hours you are happy to teach and students can pick a time
              inside them, each seeing it on their own clock.
            </Empty>
          ) : (
            <Rows>
              <Row
                label="Hours a week"
                value={`About ${weeklyHours} ${weeklyHours === 1 ? "hour" : "hours"}`}
              />
              <Row
                label="Days you teach"
                value={days.map((weekday) => DAY_NAMES[weekday]).join(", ")}
              />
              <Row
                label="Notice you need"
                value={
                  profile.minNoticeHours === 0
                    ? "None, the next free time can be booked"
                    : `${profile.minNoticeHours} hours`
                }
              />
              <Row label="Bookable up to" value={`${profile.bookingHorizonDays} days ahead`} />
              <Row label="Your time zone" value={profile.timezone} />
            </Rows>
          )}

          <div className="mt-6 pt-1">
            <ButtonLink
              href="/teacher/availability"
              variant={active.length === 0 ? "primary" : "outline"}
              size="sm"
            >
              {active.length === 0 ? "Set your hours" : "Change your hours"} <Arrow />
            </ButtonLink>
          </div>
        </Panel>
      </Reveal>

      <Reveal delay={0.24}>
        {bookable ? (
          <Notice tone="ok" icon={CalendarCheck} title="You can be assigned lessons">
            Your profile is public and your calendar is open, so an admin can assign you a paid
            order&rsquo;s lesson from the hours you have declared free. We email you as soon as one is
            scheduled, and everything assigned shows under Your schedule.
          </Notice>
        ) : (
          <Notice tone="warn" icon={CalendarClock} title="Nobody can assign you a lesson yet">
            An admin schedules lessons against a teacher&rsquo;s own declared availability, and two
            things have to be true before that can happen.{" "}
            {profile.isLive
              ? "Your profile is public."
              : "Your profile is hidden, so students cannot find you."}{" "}
            {active.length > 0
              ? "Your calendar is open."
              : "Your calendar is empty, so there is no time to assign."}
          </Notice>
        )}
      </Reveal>
    </div>
  );
}
