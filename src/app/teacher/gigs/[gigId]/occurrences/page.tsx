import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeft, TriangleAlert } from "lucide-react";

import { GroupOccurrenceScheduler } from "@/components/teachers/group-occurrence-scheduler";
import { ButtonLink } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { slotsForGig } from "@/lib/availability-queries";
import { occurrencesForGig } from "@/lib/booking/groups";
import { requireUser } from "@/lib/session";
import { gigById, isUuid, profileForUser } from "@/lib/teacher-queries";

export const metadata: Metadata = {
  title: "Schedule this class",
  robots: { index: false, follow: false },
};

/**
 * Scheduling occurrences of one group gig.
 *
 * The picker reuses `slotsForGig`, the SAME engine `startCheckout` re-runs a
 * student's pick against: a teacher's weekly hours, blocked days and notice
 * period already say when they are free, and a group occurrence is booked
 * onto exactly the same calendar a one-to-one lesson would be. What the
 * teacher picks is re-validated server-side by `scheduleGroupOccurrence`
 * (`src/lib/booking/groups.ts`), never trusted from the form alone.
 *
 * The one thing this grid cannot see is another already-scheduled group
 * occurrence with no seats sold yet: it has no `booking_holds` row, so
 * `busyIntervals` (what `slotsForGig` reads occupancy from) does not know
 * about it. `scheduleGroupOccurrence` catches that case server-side with
 * `teacherHasGroupOccurrenceConflict`, which is why a pick that looked free
 * here can still come back "conflict" and ask for another time, the same
 * kind of a-few-seconds-stale answer a student's own checkout tolerates.
 */
export default async function TeacherOccurrencesPage(props: {
  params: Promise<{ gigId: string }>;
}) {
  const { gigId } = await props.params;

  const user = await requireUser(`/teacher/gigs/${gigId}/occurrences`);
  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") redirect("/account/teach");

  if (!isUuid(gigId)) notFound();

  const gig = await gigById(gigId);
  if (!gig || gig.teacherProfileId !== profile.id) notFound();
  if (gig.type !== "group") redirect("/teacher/gigs");

  const backLink = (
    <p className="mb-8">
      <Link
        href="/teacher/gigs"
        className="inline-flex items-center gap-2 text-[0.85rem] font-semibold text-ink-500 underline-offset-4 transition-colors hover:text-ink-900 hover:underline"
      >
        <ArrowLeft className="size-4" /> Back to your lessons
      </Link>
    </p>
  );

  /* `slotsForGig` reads through `bookableGig`, which requires `status = 'live'`
     and the teacher to be publicly visible, exactly like a student's own
     checkout does. A draft or paused gig therefore has nothing to pick a time
     from yet, and saying so plainly beats an empty calendar that looks like
     the teacher simply has no free hours. */
  if (gig.status !== "live") {
    return (
      <div>
        {backLink}
        <Notice tone="warn" icon={TriangleAlert} title="Publish this lesson first">
          <p>
            {gig.title} is currently {gig.status === "draft" ? "a draft" : gig.status}, so
            students cannot see or book it yet. Set it live from your lessons page, then come
            back here to schedule when it runs.
          </p>
          <p className="mt-4">
            <ButtonLink href="/teacher/gigs" size="sm">
              Go to your lessons
            </ButtonLink>
          </p>
        </Notice>
      </div>
    );
  }

  const [occurrences, grid] = await Promise.all([
    occurrencesForGig(gigId, { includePast: true }),
    slotsForGig({ gigId, studentTimezone: profile.timezone }),
  ]);

  return (
    <div>
      {backLink}
      <GroupOccurrenceScheduler
        gigId={gig.id}
        gigTitle={gig.title}
        durationMinutes={gig.durationMinutes}
        seatCapacity={gig.seatCapacity ?? 0}
        teacherTimezone={profile.timezone}
        days={grid?.days ?? {}}
        counts={grid?.counts ?? {}}
        occurrences={occurrences.map((occurrence) => ({
          lessonSessionId: occurrence.lessonSessionId,
          startsAt: occurrence.startsAt.toISOString(),
          endsAt: occurrence.endsAt.toISOString(),
          status: occurrence.status,
          seatCapacity: occurrence.seatCapacity,
          seatsTaken: occurrence.seatsTaken,
          seatsHeld: occurrence.seatsHeld,
          seatsRemaining: occurrence.seatsRemaining,
        }))}
      />
    </div>
  );
}
