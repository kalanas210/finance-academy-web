import { NextResponse } from "next/server";

import { slotsForGig } from "@/lib/availability-queries";
import type { CheckoutErrorResponse } from "@/lib/booking/api-types";
import { isValidTimezone, resolveStudentTimezone } from "@/lib/booking/timezones";
import { dbConfigured } from "@/lib/db";
import { getRegion } from "@/lib/region-server";

export const dynamic = "force-dynamic";

/**
 * GET /api/gigs/[gigId]/availability?timezone=Pacific/Auckland
 *
 * Every bookable start for one gig over its teacher's horizon, grouped by the
 * student's own calendar day. Public and unauthenticated, because a visitor
 * has to be able to see when a teacher is free before deciding to sign up.
 *
 * This is the SAME read `startCheckout` performs, through the same
 * `slotsForGig`. That is the point: a start this endpoint did not offer cannot
 * be booked, because the check at checkout is not a second implementation of
 * the rules but a re-run of this one.
 *
 * The response is never cached. Occupancy changes the moment another student
 * starts a checkout, and a stale grid would send two people at the same slot.
 */

const NO_STORE = { "Cache-Control": "no-store" } as const;

function refuse(body: CheckoutErrorResponse, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

export async function GET(
  request: Request,
  ctx: RouteContext<"/api/gigs/[gigId]/availability">,
) {
  const { gigId } = await ctx.params;
  const reported = new URL(request.url).searchParams.get("timezone");

  /* A zone Intl does not know is a client bug, not a missing gig, so it says
     so rather than quietly rendering the teacher's clock. Absent is fine: the
     visitor's region gives a sensible default. */
  if (reported !== null && !isValidTimezone(reported)) {
    return refuse(
      { error: "bad_request", message: "That is not a time zone we recognise." },
      400,
    );
  }

  if (!dbConfigured()) {
    return refuse(
      {
        error: "database_unavailable",
        message: "Availability is temporarily unavailable. Please try again in a few minutes.",
      },
      503,
    );
  }

  const timezone = resolveStudentTimezone(reported, await getRegion());

  /* `slotsForGig` refuses a gig that is not live and a teacher who is not
     publicly visible before it touches the engine, and it clamps the horizon,
     so an unauthenticated caller cannot make this generate an unbounded grid. */
  const availability = await slotsForGig({ gigId, studentTimezone: timezone });

  if (!availability) {
    return refuse(
      {
        error: "gig_unavailable",
        message: "We could not find that lesson. It may have been paused or removed.",
      },
      404,
    );
  }

  return NextResponse.json(availability, { headers: NO_STORE });
}
