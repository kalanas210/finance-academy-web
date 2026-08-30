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
import { gigsFor, profileForUser } from "@/lib/teacher-queries";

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
 * Three panels and one honest note about whether anybody can actually book
 * them. Booking is live from this release, so the three things that have to be
 * true before a student can pay for a lesson are all shown here: a public
 * profile, at least one live lesson, and hours on the calendar. Missing any one
 * of them is silent everywhere else, and a teacher would otherwise sit waiting
 * for a request that cannot be made.
 */
export default async function TeacherDashboardPage() {
  const user = await requireUser("/teacher");
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  const [gigs, rules] = await Promise.all([gigsFor(profile.id), ruleRowsFor(profile.id)]);

  const live = gigs.filter((gig) => gig.status === "live").length;
  const drafts = gigs.length - live;

  /* Only active windows count. A switched-off rule is a window the teacher has
     taken back, and the slot engine never sees one. */
  const active = rules.filter((rule) => rule.isActive);
  const weeklyMinutes = active.reduce((sum, rule) => sum + (rule.endMinute - rule.startMinute), 0);
  const weeklyHours = Math.round((weeklyMinutes / 60) * 10) / 10;
  const days = WEEK_ORDER.filter((weekday) => active.some((rule) => rule.weekday === weekday));

  /* The three conditions, in the order a teacher can fix them. */
  const bookable = profile.isLive && live > 0 && active.length > 0;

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
          <Notice tone="ok" icon={CalendarCheck} title="Students can book and pay you">
            Your profile is public, your live lessons are on it, and your calendar is open, so a
            student can pick a time and pay for it there and then. We email you as soon as one
            lands, and everything booked shows under Your schedule. A student who cancels 24 hours
            or more before the start is refunded in full; inside 24 hours the lesson is yours to
            keep, and you can waive that if you would rather.
          </Notice>
        ) : (
          <Notice tone="warn" icon={CalendarClock} title="Nobody can book you yet">
            Booking and payments are open on Lemon Learning, and three things have to be true before
            a student can reach you.{" "}
            {profile.isLive
              ? "Your profile is public."
              : "Your profile is hidden, so students cannot find you."}{" "}
            {live > 0
              ? `You have ${live === 1 ? "a live lesson" : `${live} live lessons`}.`
              : "None of your lessons are live, and a student books a lesson rather than a bare time slot."}{" "}
            {active.length > 0
              ? "Your calendar is open."
              : "Your calendar is empty, so there is no time to pick."}
          </Notice>
        )}
      </Reveal>
    </div>
  );
}
