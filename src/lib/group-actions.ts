"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { audit } from "@/lib/audit";
import { scheduleGroupOccurrence } from "@/lib/booking/groups";
import { getCurrentUser } from "@/lib/session";
import { gigById, profileForUser } from "@/lib/teacher-queries";
/* Type-only import: erased at compile time, so it adds no action surface to
   the "use server" module that owns `ActionState`, matching the precedent
   already set by `src/lib/availability-actions.ts`. */
import type { ActionState } from "@/lib/teacher-actions";

/**
 * The teacher's own group-occurrence scheduler.
 *
 * A separate module from `teacher-actions.ts`, for the same reason
 * `availability-actions.ts` is: every export of a `"use server"` module is a
 * network-callable endpoint, so a gig write and a calendar write already live
 * apart, and a class-scheduling write joins the calendar-shaped file rather
 * than growing the surface of either existing one.
 *
 * Ownership is re-derived from the session on every call and never trusted
 * from a form field, exactly like the availability actions: a hidden gig id
 * is a suggestion from the browser, and `scheduleGroupOccurrence` itself
 * re-checks that this teacher's profile actually owns the gig before it
 * writes anything.
 */

const RETURN_TO_LOGIN = (gigId: string) =>
  `/login?next=${encodeURIComponent(`/teacher/gigs/${gigId}/occurrences`)}`;

function field(form: FormData, name: string, max = 200): string {
  const value = form.get(name);
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/**
 * Schedules one occurrence of a group gig from a start instant the teacher
 * picked off their own availability grid (`GET /api/gigs/[gigId]/availability`,
 * the same engine `startCheckout` re-validates a student's pick against).
 *
 * `startISO` is trusted no further than that grid trusts a student's pick:
 * `scheduleGroupOccurrence` re-derives `endsAt` from the gig's own duration
 * and re-checks the teacher's calendar itself, so a stale or hand-edited
 * instant is refused server-side rather than quietly booked.
 */
export async function scheduleOccurrenceAction(
  _prev: ActionState,
  form: FormData,
): Promise<ActionState> {
  const gigId = field(form, "gigId", 40);
  const startISO = field(form, "startISO", 40);

  const user = await getCurrentUser();
  if (!user) redirect(RETURN_TO_LOGIN(gigId));

  const profile = await profileForUser(user.id);
  if (!profile || profile.status !== "approved") {
    return { error: "Only approved teachers can schedule classes." };
  }

  if (!gigId || !startISO) {
    return { error: "Please choose a time before scheduling." };
  }

  const startsAt = new Date(startISO);
  if (Number.isNaN(startsAt.getTime())) {
    return { error: "That is not a time we recognise. Please pick another one." };
  }

  const gig = await gigById(gigId);
  if (!gig || gig.teacherProfileId !== profile.id) {
    return { error: "We could not find that class." };
  }
  if (gig.type !== "group") {
    return { error: "Only group classes can be scheduled ahead of time like this." };
  }

  const result = await scheduleGroupOccurrence({
    gigId,
    teacherProfileId: profile.id,
    startsAt,
  });

  if (!result.ok) {
    const message =
      result.reason === "conflict"
        ? "You are already teaching something else at that time. Please pick another slot from the calendar."
        : result.reason === "invalid_time"
          ? "That time has already passed. Please pick a time still to come."
          : "Only group classes with a seat capacity can be scheduled this way.";
    return { error: message };
  }

  await audit({
    actorId: user.id,
    action: "group_occurrence.scheduled",
    entityType: "lesson_session",
    entityId: result.lessonSessionId,
    detail: { gigId, startsAt: startsAt.toISOString() },
  });

  revalidatePath(`/teacher/gigs/${gigId}/occurrences`);

  return { ok: "Scheduled. Students can now book a seat of this class." };
}
