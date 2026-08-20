import { NextResponse } from "next/server";
import { addDays } from "date-fns";
import { BOOKING_HORIZON_DAYS, generateSlots } from "@/lib/availability";
import { getBusyIntervals, googleConfigured } from "@/lib/google-calendar";

export const dynamic = "force-dynamic";

/**
 * GET /api/availability?duration=60&timezone=Pacific/Auckland
 *
 * Returns every bookable day over the horizon with its slots, already
 * converted into the requested time zone. The client keeps this in memory so
 * moving between months and back is instant.
 */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const duration = Number(searchParams.get("duration") ?? 60);
  const timezone = searchParams.get("timezone") ?? "Pacific/Auckland";

  if (!Number.isFinite(duration) || duration < 15 || duration > 240) {
    return NextResponse.json({ error: "Invalid duration" }, { status: 400 });
  }

  try {
    Intl.DateTimeFormat(undefined, { timeZone: timezone });
  } catch {
    return NextResponse.json({ error: "Invalid timezone" }, { status: 400 });
  }

  const now = new Date();
  const busy = await getBusyIntervals(now, addDays(now, BOOKING_HORIZON_DAYS + 2));
  const byDay = generateSlots({ durationMinutes: duration, timezone, busy, now });

  const days = Object.fromEntries(
    [...byDay.entries()].filter(([, slots]) => slots.length > 0).sort(([a], [b]) => a.localeCompare(b)),
  );

  return NextResponse.json({
    timezone,
    duration,
    source: googleConfigured() ? "google-calendar" : "working-hours",
    days,
  });
}
