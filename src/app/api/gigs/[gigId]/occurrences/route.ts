import { NextResponse } from "next/server";

import type { CheckoutErrorResponse, GroupOccurrencesResponse } from "@/lib/booking/api-types";
import { occurrencesForGig } from "@/lib/booking/groups";
import { dbConfigured } from "@/lib/db";
import { bookableGig } from "@/lib/teacher-queries";

export const dynamic = "force-dynamic";

/**
 * GET /api/gigs/[gigId]/occurrences
 *
 * Every bookable occurrence of one group gig, soonest first. The group-seat
 * sibling of `GET /api/gigs/[gigId]/availability`: that route answers "when
 * could a one-to-one lesson start", generated fresh from the teacher's
 * weekly hours, and this one answers "which already-scheduled classes still
 * have room", read straight off `lesson_sessions`. A group occurrence's time
 * is whatever the teacher chose when they scheduled it, not something this
 * route or the browser ever generates.
 *
 * Public and unauthenticated, exactly like the availability route: a visitor
 * has to be able to see when seats are open before deciding to sign up.
 *
 * Never cached. A seat taken by another student between two requests must be
 * reflected immediately, or two readers of a stale response could both be
 * shown the same last seat as free.
 */

const NO_STORE = { "Cache-Control": "no-store" } as const;

function refuse(body: CheckoutErrorResponse, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function GET(_request: Request, ctx: { params: Promise<{ gigId: string }> }) {
  const { gigId } = await ctx.params;

  if (!dbConfigured()) {
    return refuse(
      {
        error: "database_unavailable",
        message: "Availability is temporarily unavailable. Please try again in a few minutes.",
      },
      503,
    );
  }

  /* `bookableGig` already refuses a gig that is not live and a teacher who is
     not publicly visible, exactly as the availability route relies on it.
     A gig that is not a group class has no occurrences to list, so it is
     refused here rather than quietly answering an empty list, which would
     read as "nothing is scheduled yet" instead of "this is not that kind of
     lesson". */
  const found = await bookableGig(gigId);
  if (!found || found.gig.type !== "group") {
    return refuse(
      {
        error: "gig_unavailable",
        message: "We could not find that class. It may have been paused or removed.",
      },
      404,
    );
  }

  const occurrences = await occurrencesForGig(gigId);

  const body: GroupOccurrencesResponse = {
    occurrences: occurrences.map((occurrence) => ({
      lessonSessionId: occurrence.lessonSessionId,
      startsAt: occurrence.startsAt.toISOString(),
      endsAt: occurrence.endsAt.toISOString(),
      seatCapacity: occurrence.seatCapacity,
      seatsRemaining: occurrence.seatsRemaining,
      full: occurrence.seatsRemaining <= 0,
    })),
  };

  return NextResponse.json(body, { headers: NO_STORE });
}
