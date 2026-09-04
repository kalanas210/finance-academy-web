import { NextResponse } from "next/server";

import { startOrderCheckout, type OrderCheckoutErrorCode } from "@/lib/booking/order-checkout";
import { getCurrentUser } from "@/lib/session";
import { isUuid } from "@/lib/teacher-queries";

export const dynamic = "force-dynamic";

/**
 * POST /api/orders/intent
 *
 * A thin wrapper over `startOrderCheckout`, in the same shape as
 * `POST /api/checkout/intent`: this handler only reads the request, decides
 * whether a signed-in student is asking, and maps a refusal onto a status
 * code. Everything that decides money, the course row and the Stripe intent
 * lives in `startOrderCheckout` itself, region included - it resolves that
 * from the STUDENT's own cookies and headers rather than taking it as an
 * argument, because a webhook cannot read either at all.
 *
 * The body carries exactly `courseId`, `hours` and an optional `comment`.
 * There is no price, no currency and no region in it, and adding one later
 * would be a security regression rather than a feature.
 */

type OrderIntentErrorResponse = { error: OrderCheckoutErrorCode | "not_signed_in" | "bad_request"; message: string };

const NO_STORE = { "Cache-Control": "no-store" } as const;

function refuse(body: OrderIntentErrorResponse, status: number) {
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
        message: "Please sign in to buy a course. Nothing is lost while you do.",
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

  const courseId = readString(body, "courseId").trim();
  const comment = readString(body, "comment");
  const hoursRaw = body.hours;
  const hours = typeof hoursRaw === "number" ? hoursRaw : Number(hoursRaw);

  if (!courseId || !isUuid(courseId)) {
    return refuse(
      { error: "bad_request", message: "Please choose a course before continuing." },
      400,
    );
  }

  if (!Number.isFinite(hours)) {
    return refuse(
      { error: "bad_request", message: "Please choose how many hours you would like." },
      400,
    );
  }

  try {
    const result = await startOrderCheckout({
      user,
      courseId,
      hours,
      comment: comment || undefined,
    });

    if (!result.ok) {
      return refuse({ error: result.error, message: result.message }, result.httpStatus);
    }

    return NextResponse.json(
      result.provider === "stripe"
        ? { reference: result.reference, provider: "stripe", stripe: result.stripe }
        : { reference: result.reference, provider: "simulated" },
      { headers: NO_STORE },
    );
  } catch (error) {
    /* `startOrderCheckout` already catches Stripe failures and answers
       provider_unavailable, so anything that escapes is our side: Postgres,
       or a bug. Nothing has been charged at this point. */
    console.error("[orders] intent failed:", error);
    return refuse(
      {
        error: "database_unavailable",
        message:
          "Something went wrong starting your order. Nothing has been charged. Please try again in a moment.",
      },
      503,
    );
  }
}
