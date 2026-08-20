import { NextResponse } from "next/server";
import { googleConfigured } from "@/lib/google-calendar";
import { isSandbox, payhereConfigured } from "@/lib/payhere";

export const dynamic = "force-dynamic";

/**
 * GET /api/status
 * A quick check of which integrations are wired up. Reports only booleans, so
 * it is safe to hit from a browser while setting the credentials up.
 */
export async function GET() {
  const google = googleConfigured();
  const payhere = payhereConfigured();

  return NextResponse.json({
    googleCalendar: {
      configured: google,
      calendarId: google ? (process.env.GOOGLE_CALENDAR_ID ?? "primary") : null,
      missing: google
        ? []
        : ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REFRESH_TOKEN"].filter(
            (k) => !process.env[k],
          ),
      effect: google
        ? "Bookings create a real event, a Meet link and an emailed invite."
        : "Bookings run in demo mode with a placeholder meeting link.",
    },
    payhere: {
      configured: payhere,
      mode: isSandbox() ? "sandbox" : "live",
      missing: payhere
        ? []
        : ["PAYHERE_MERCHANT_ID", "PAYHERE_MERCHANT_SECRET"].filter((k) => !process.env[k]),
      effect: payhere
        ? "The payment step opens the real PayHere checkout."
        : "The payment step simulates a successful sandbox payment.",
    },
  });
}
