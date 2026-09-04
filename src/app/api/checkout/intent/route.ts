import { NextResponse } from "next/server";

import type { CheckoutErrorResponse } from "@/lib/booking/api-types";
import { startGroupCheckout } from "@/lib/booking/group-checkout";
import { getRegion } from "@/lib/region-server";
import { getCurrentUser } from "@/lib/session";
import { isUuid } from "@/lib/teacher-queries";

export const dynamic = "force-dynamic";

/**
 * POST /api/checkout/intent
 *
 * A thin wrapper over `startGroupCheckout` (S7 groups, a seat of an
 * already-scheduled occurrence). One-to-one booking no longer goes through
 * this route as of S9: it does not choose a teacher or a time at all any
 * more, so it has nothing to post here, and instead posts to
 * `/api/orders/intent` from `/courses` (`startOrderCheckout`). Everything
 * that decides money, slots and permission for a group seat lives in
 * `startGroupCheckout`; this handler only reads the request, resolves the
 * region from the STUDENT's own cookies and headers, and maps a refusal onto
 * a status code.
 *
 * The body carries `lessonSessionId` (a group seat, an occurrence the
 * teacher already scheduled). There is no amount, no currency, no teacher
 * and no region in it, and adding one later would be a security regression
 * rather than a feature. The region is read here, on this request, because a
 * webhook cannot read it at all and would stamp every row `global` if it
 * tried.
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

  const lessonSessionId = readString(body, "lessonSessionId").trim();
  const timezone = readString(body, "timezone").trim();
  const note = readString(body, "note");

  if (!lessonSessionId || !timezone) {
    return refuse(
      { error: "bad_request", message: "Please choose a lesson and a time before continuing." },
      400,
    );
  }

  if (!isUuid(lessonSessionId)) {
    return refuse(
      { error: "bad_request", message: "Please choose a class time before continuing." },
      400,
    );
  }

  try {
    const result = await startGroupCheckout({
      user,
      lessonSessionId,
      timezone,
      /* Resolved once, here, on the student's own request. Frozen onto the
         hold and never re-detected downstream. */
      region: await getRegion(),
      note: note || undefined,
    });

    if (!result.ok) {
      return refuse({ error: result.error, message: result.message }, result.httpStatus);
    }

    return NextResponse.json(result.intent, { headers: NO_STORE });
  } catch (error) {
    /*
     * `startGroupCheckout` already catches provider failures and answers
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
