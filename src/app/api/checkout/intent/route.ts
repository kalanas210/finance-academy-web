import { NextResponse } from "next/server";

import type { CheckoutErrorResponse } from "@/lib/booking/api-types";
import { startCheckout } from "@/lib/booking/checkout";
import { startGroupCheckout } from "@/lib/booking/group-checkout";
import { getRegion } from "@/lib/region-server";
import { getCurrentUser } from "@/lib/session";
import { isUuid } from "@/lib/teacher-queries";

export const dynamic = "force-dynamic";

/**
 * POST /api/checkout/intent
 *
 * A thin wrapper over `startCheckout` (one-to-one) or `startGroupCheckout`
 * (S7 groups, a seat of an already-scheduled occurrence). Everything that
 * decides money, slots and permission lives in one of those two modules; this
 * handler only reads the request, resolves the region from the STUDENT's own
 * cookies and headers, decides which of the two to call, and maps a refusal
 * onto a status code.
 *
 * The body carries exactly one of `startISO` (one-to-one, an instant the
 * availability endpoint offered) or `lessonSessionId` (a group seat, an
 * occurrence the teacher already scheduled). There is no amount, no currency,
 * no teacher and no region in it either way, and adding one later would be a
 * security regression rather than a feature. The region is read here, on
 * this request, because a webhook cannot read it at all and would stamp
 * every row `global` if it tried.
 */

const NO_STORE = { "Cache-Control": "no-store" } as const;

function refuse(body: CheckoutErrorResponse, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/** A JSON body that is an object rather than a list, a number or null. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(source: Record<string, unknown>, key: string): string {
  const value = source[key];
  return typeof value === "string" ? value : "";
}

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) {
    return refuse(
      {
        error: "not_signed_in",
        message: "Please sign in to book a lesson. Your place is kept while you do.",
      },
      401,
    );
  }

  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body)) {
    return refuse(
      { error: "bad_request", message: "We could not read that request. Please try again." },
      400,
    );
  }

  const gigId = readString(body, "gigId").trim();
  const startISO = readString(body, "startISO").trim();
  const lessonSessionId = readString(body, "lessonSessionId").trim();
  const timezone = readString(body, "timezone").trim();
  const note = readString(body, "note");

  /* S7 groups: a seat booking sends `lessonSessionId` instead of `startISO`,
     because a group occurrence's time is whatever the teacher scheduled
     rather than a start picked out of a freshly generated grid. Exactly one
     of the two branches below runs. */
  const isGroupSeat = lessonSessionId.length > 0;

  if (!gigId || !timezone) {
    return refuse(
      { error: "bad_request", message: "Please choose a lesson and a time before continuing." },
      400,
    );
  }

  if (isGroupSeat) {
    if (!isUuid(lessonSessionId)) {
      return refuse(
        { error: "bad_request", message: "Please choose a class time before continuing." },
        400,
      );
    }
  } else if (!startISO || Number.isNaN(Date.parse(startISO))) {
    return refuse(
      {
        error: "bad_request",
        message: "Please choose a lesson and a time before continuing.",
      },
      400,
    );
  }

  try {
    const result = isGroupSeat
      ? await startGroupCheckout({
          user,
          lessonSessionId,
          timezone,
          /* Resolved once, here, on the student's own request. Frozen onto
             the hold and never re-detected downstream, same as the
             one-to-one path. */
          region: await getRegion(),
          note: note || undefined,
        })
      : await startCheckout({
          user,
          gigId,
          startISO,
          timezone,
          region: await getRegion(),
          note: note || undefined,
        });

    if (!result.ok) {
      return refuse({ error: result.error, message: result.message }, result.httpStatus);
    }

    return NextResponse.json(result.intent, { headers: NO_STORE });
  } catch (error) {
    /*
     * `startCheckout` already catches provider failures and answers
     * provider_unavailable, so anything that escapes is our side: Postgres,
     * or a bug. Answering JSON rather than letting Next render a 500 page
     * matters because the caller is a fetch() in a client component that will
     * try to parse whatever comes back.
     *
     * Nothing has been charged at this point. The worst case is a hold that
     * was taken and never used, and that lapses on its own.
     */
    console.error("[checkout] intent failed:", error);
    return refuse(
      {
        error: "database_unavailable",
        message:
          "Something went wrong starting your checkout. Nothing has been charged. Please try again in a moment.",
      },
      503,
    );
  }
}
