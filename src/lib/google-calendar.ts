import "server-only";
import { google } from "googleapis";

/**
 * Google Calendar is optional. With no credentials the whole booking flow still
 * runs end to end, it just reports `calendarMode: "demo"` instead of writing a
 * real event. That keeps local demos and the client walkthrough working.
 */

export function googleConfigured() {
  return Boolean(
    process.env.GOOGLE_CLIENT_ID &&
      process.env.GOOGLE_CLIENT_SECRET &&
      process.env.GOOGLE_REFRESH_TOKEN,
  );
}

function calendarClient() {
  const auth = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI ?? "http://localhost:3000/api/google/callback",
  );
  auth.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });
  return google.calendar({ version: "v3", auth });
}

const CALENDAR_ID = () => process.env.GOOGLE_CALENDAR_ID ?? "primary";

/** Busy intervals on the tutor's calendar, used to hide taken slots. */
export async function getBusyIntervals(from: Date, to: Date) {
  if (!googleConfigured()) return [];
  try {
    const calendar = calendarClient();
    const res = await calendar.freebusy.query({
      requestBody: {
        timeMin: from.toISOString(),
        timeMax: to.toISOString(),
        items: [{ id: CALENDAR_ID() }],
      },
    });
    const busy = res.data.calendars?.[CALENDAR_ID()]?.busy ?? [];
    return busy
      .filter((b) => b.start && b.end)
      .map((b) => ({ start: new Date(b.start as string), end: new Date(b.end as string) }));
  } catch (error) {
    console.warn("[google-calendar] freebusy failed:", error);
    return [];
  }
}

export type CreatedEvent = {
  eventId: string;
  htmlLink: string;
  meetingLink: string;
};

/** Creates the session, generates a Meet link and emails the student an invite. */
export async function createCalendarEvent(input: {
  reference: string;
  summary: string;
  description: string;
  startISO: string;
  endISO: string;
  timezone: string;
  attendeeEmail: string;
  attendeeName: string;
}): Promise<CreatedEvent> {
  const calendar = calendarClient();

  const res = await calendar.events.insert({
    calendarId: CALENDAR_ID(),
    conferenceDataVersion: 1,
    sendUpdates: "all",
    requestBody: {
      summary: input.summary,
      description: input.description,
      start: { dateTime: input.startISO, timeZone: input.timezone },
      end: { dateTime: input.endISO, timeZone: input.timezone },
      attendees: [{ email: input.attendeeEmail, displayName: input.attendeeName }],
      conferenceData: {
        createRequest: {
          requestId: input.reference,
          conferenceSolutionKey: { type: "hangoutsMeet" },
        },
      },
      reminders: {
        useDefault: false,
        overrides: [
          { method: "email", minutes: 24 * 60 },
          { method: "popup", minutes: 30 },
        ],
      },
    },
  });

  const data = res.data;
  const meetingLink =
    data.hangoutLink ??
    data.conferenceData?.entryPoints?.find((p) => p.entryPointType === "video")?.uri ??
    "";

  return {
    eventId: data.id ?? "",
    htmlLink: data.htmlLink ?? "",
    meetingLink,
  };
}
