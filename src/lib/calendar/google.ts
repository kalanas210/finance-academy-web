import "server-only";
import { randomBytes } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";

import { decryptSecret, encryptSecret, secretsConfigured } from "@/lib/crypto/secrets";
import { getDb } from "@/lib/db";
import { courses, googleCalendarConnections, orderSessions, orders, teacherProfiles, user as userTable } from "@/lib/db/schema";

/**
 * Google Calendar/Meet, and the only code in the app that talks to it.
 *
 * Same discipline as `ensureLessonRoom` used to be (S5's only Whereby-room
 * writer, retired in S12 along with Whereby itself): every admin action,
 * every future admin screen,
 * everything reads a Calendar event's existence through the three functions
 * this file exports, never by calling Google directly. One admin connects one
 * Google account via OAuth (`src/app/api/admin/google/{connect,callback}/
 * route.ts`); every lesson an admin schedules gets a real event with a
 * `conferenceData`-minted Meet link on that one calendar, with the student and
 * teacher as attendees.
 *
 * Degrades exactly like PayHere, Stripe and Whereby before it
 * (`payhereConfigured()`, `stripeConfigured()`, `wherebyConfigured()`): with
 * no `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, or with a connection but no
 * `GOOGLE_TOKEN_ENCRYPTION_KEY` to read the stored refresh token back with,
 * `googleCalendarConfigured()` reports false, the admin settings screen shows
 * "not connected", and scheduling an order session still writes the row and
 * still notifies both parties by email - it just never gets a Meet link, and
 * `google_event_id`/`google_meet_link` stay null until an admin connects a
 * Google account. Nothing here ever throws back at a caller: every export
 * fails closed to a typed "skipped"/"unavailable" result instead, because the
 * `order_sessions` write it runs after has already committed.
 */

/* ────────────────────────────────────────────────────────────────────────────
   Configuration
   ──────────────────────────────────────────────────────────────────────────── */

const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const CALENDAR_API_BASE = "https://www.googleapis.com/calendar/v3";

/**
 * `calendar.events`, the narrowest scope that can create an event with
 * `conferenceData` (a full Meet-minting event), not the blanket `calendar`
 * scope, which would also let this app read and edit every other event on the
 * connected admin's calendar. `openid email` rides alongside it purely so the
 * token exchange's `id_token` carries the connected address for the "connected
 * as x@gmail.com" line on the admin screen - it asks for nothing about the
 * calendar itself.
 */
const SCOPES = "openid email https://www.googleapis.com/auth/calendar.events";

/** Same ten seconds every other provider integration in this app allows. */
const REQUEST_TIMEOUT_MS = 10_000;

/** 60 seconds of slack, matching the shape of PayPal's own token cache. */
const TOKEN_EXPIRY_SLACK_MS = 60_000;

/** Shared between the connect and callback routes; not read anywhere else. */
export const GOOGLE_OAUTH_STATE_COOKIE = "ll_google_oauth_state";

/**
 * True when this deployment can mint a Google authorization url AND safely
 * store what comes back from it. The encryption key is checked here, not only
 * inside `storeGoogleConnection`, so the admin "Connect" button itself can
 * stay hidden rather than running a whole OAuth round trip only to fail to
 * save its result.
 */
export function googleCalendarConfigured(): boolean {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && secretsConfigured());
}

/**
 * The one fixed callback address Google is told about, in its own console, at
 * setup time. Computed from `NEXT_PUBLIC_SITE_URL` (the same base every email
 * link in `src/lib/email.ts` uses) rather than a separate env var, since the
 * path itself never varies - kept local rather than imported from
 * `email.ts` so this module's only real dependency stays the database and the
 * two crypto helpers, matching `whereby.ts`'s own self-containedness.
 */
function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

function redirectUri(): string {
  return `${siteUrl()}/api/admin/google/callback`;
}

/**
 * The url the "Connect Google Calendar" button sends an admin to.
 *
 * `access_type=offline` asks for a refresh token at all, and `prompt=consent`
 * asks Google to hand one back even on a reconnect, where it would otherwise
 * be silently omitted because the same client already holds a grant for this
 * scope - `storeGoogleConnection` below still has a fallback for the rare case
 * that happens anyway, but this is what keeps that fallback rarely needed.
 * `state` is a single-use random value the connect route stamps into a cookie
 * and the callback route checks back, so a request to our own callback url
 * cannot be forged into connecting an account nobody here consented to.
 */
export function googleAuthorizationUrl(state: string): string {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? "",
    redirect_uri: redirectUri(),
    response_type: "code",
    scope: SCOPES,
    access_type: "offline",
    prompt: "consent",
    state,
  });
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

/* ────────────────────────────────────────────────────────────────────────────
   Token exchange and refresh
   ──────────────────────────────────────────────────────────────────────────── */

type TokenExchangeResult =
  | {
      ok: true;
      accessToken: string;
      /** Null on the rare re-consent where Google omits it - see the comment
          on `googleAuthorizationUrl` above. */
      refreshToken: string | null;
      expiresIn: number;
      scope: string;
      email: string | null;
    }
  | { ok: false; error: string };

/**
 * Reads the `email` claim out of an `id_token` JWT without verifying its
 * signature. Safe here specifically because this token arrived directly from
 * Google's own token endpoint over a server-to-server TLS connection this
 * function itself just made - it never passed through the browser or any
 * other untrusted hop, so there is nothing for a signature check to catch
 * that TLS has not already ruled out. Never do this with an id_token handed
 * to a route BY a client.
 */
function emailFromIdToken(idToken: string): string | null {
  try {
    const payloadSegment = idToken.split(".")[1];
    if (!payloadSegment) return null;
    const json = Buffer.from(payloadSegment, "base64url").toString("utf8");
    const payload = JSON.parse(json) as { email?: unknown };
    return typeof payload.email === "string" ? payload.email : null;
  } catch {
    return null;
  }
}

/** The callback route's one call: trades the `code` Google redirected back
    with for real tokens. */
export async function exchangeCodeForTokens(code: string): Promise<TokenExchangeResult> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return { ok: false, error: "not_configured" };

  let response: Response;
  try {
    response = await fetch(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: redirectUri(),
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, error: "Google could not be reached to finish connecting." };
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || typeof payload?.access_token !== "string") {
    return { ok: false, error: `Google rejected the connection (${response.status}).` };
  }

  return {
    ok: true,
    accessToken: payload.access_token,
    refreshToken: typeof payload.refresh_token === "string" ? payload.refresh_token : null,
    expiresIn: typeof payload.expires_in === "number" ? payload.expires_in : 3600,
    scope: typeof payload.scope === "string" ? payload.scope : SCOPES,
    email: typeof payload.id_token === "string" ? emailFromIdToken(payload.id_token) : null,
  };
}

type RefreshResult = { ok: true; accessToken: string; expiresIn: number } | { ok: false; error: string };

async function refreshAccessToken(refreshToken: string): Promise<RefreshResult> {
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  if (!clientId || !clientSecret) return { ok: false, error: "not_configured" };

  let response: Response;
  try {
    response = await fetch(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        refresh_token: refreshToken,
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "refresh_token",
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, error: "Google could not be reached to refresh the connection." };
  }

  const payload = await response.json().catch(() => null);
  if (!response.ok || typeof payload?.access_token !== "string") {
    return { ok: false, error: `Google rejected the refresh (${response.status}).` };
  }

  return {
    ok: true,
    accessToken: payload.access_token,
    expiresIn: typeof payload.expires_in === "number" ? payload.expires_in : 3600,
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   The connection row - one, replaced wholesale on reconnect
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Called once by the callback route, after a successful token exchange.
 * Deletes whatever row is there and inserts a fresh one: this platform holds
 * exactly one Calendar connection, and "reconnecting replaces it" (the
 * client's own confirmed decision - BUILD-PLAYBOOK-V2.md section 6.1) is
 * clearer as a hard replace than as an update against an id nothing else ever
 * needs to know.
 */
export async function storeGoogleConnection(input: {
  accountEmail: string | null;
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number;
  scope: string;
  connectedBy: string;
}): Promise<boolean> {
  const db = getDb();
  if (!db) return false;

  const encryptedAccess = encryptSecret(input.accessToken);
  if (!encryptedAccess) {
    console.error("[google-calendar] cannot store a connection: GOOGLE_TOKEN_ENCRYPTION_KEY is not set.");
    return false;
  }

  const [existing] = await db.select().from(googleCalendarConnections).limit(1);

  /* Google omits refresh_token on some re-consents even with prompt=consent
     (a documented edge case for a client that already holds a live grant for
     the same scopes). Reusing the previous one here is what stops a
     reconnect click from silently downgrading a working connection into one
     that can refresh for one hour and then die. */
  const refreshToken = input.refreshToken ? encryptSecret(input.refreshToken) : (existing?.refreshToken ?? null);

  await db.transaction(async (tx) => {
    await tx.delete(googleCalendarConnections);
    await tx.insert(googleCalendarConnections).values({
      googleAccountEmail: input.accountEmail ?? existing?.googleAccountEmail ?? null,
      accessToken: encryptedAccess,
      refreshToken,
      tokenExpiresAt: new Date(Date.now() + input.expiresIn * 1000),
      scope: input.scope,
      connectedBy: input.connectedBy,
      connectedAt: new Date(),
    });
  });

  return true;
}

export type GoogleCalendarStatus =
  | { configured: false }
  | { configured: true; connected: false }
  | { configured: true; connected: true; accountEmail: string | null; connectedAt: Date | null };

/** What the admin settings screen renders. Never throws. */
export async function googleCalendarStatus(): Promise<GoogleCalendarStatus> {
  if (!googleCalendarConfigured()) return { configured: false };

  const db = getDb();
  if (!db) return { configured: true, connected: false };

  const [row] = await db
    .select()
    .from(googleCalendarConnections)
    .orderBy(desc(googleCalendarConnections.connectedAt))
    .limit(1);

  if (!row || !row.refreshToken) return { configured: true, connected: false };

  return {
    configured: true,
    connected: true,
    accountEmail: row.googleAccountEmail,
    connectedAt: row.connectedAt,
  };
}

/**
 * The one and only reader of the stored tokens. Refreshes and persists a new
 * access token when the stored one is expired or near-expiry, mirroring
 * PayPal's own cached-token pattern (`src/lib/paypal.ts`) but against the
 * database row rather than `globalThis`, because a user-consented refresh
 * token has to survive a process restart - PayPal's client-credentials token
 * does not, since it is always re-mintable from static secrets alone.
 *
 * Returns `null` for every failure mode (not configured, no connection, a
 * decrypt failure, a rejected refresh) rather than throwing, so every caller
 * can treat "no token" as the ordinary, expected "Calendar is not connected"
 * case.
 */
export async function getGoogleAccessToken(): Promise<string | null> {
  if (!googleCalendarConfigured()) return null;

  const db = getDb();
  if (!db) return null;

  const [row] = await db
    .select()
    .from(googleCalendarConnections)
    .orderBy(desc(googleCalendarConnections.connectedAt))
    .limit(1);
  if (!row || !row.refreshToken) return null;

  const now = Date.now();
  if (row.accessToken && row.tokenExpiresAt && row.tokenExpiresAt.getTime() > now + TOKEN_EXPIRY_SLACK_MS) {
    const cached = decryptSecret(row.accessToken);
    if (cached) return cached;
  }

  const refreshToken = decryptSecret(row.refreshToken);
  if (!refreshToken) return null;

  const refreshed = await refreshAccessToken(refreshToken);
  if (!refreshed.ok) {
    console.error("[google-calendar] token refresh failed:", refreshed.error);
    return null;
  }

  const encryptedAccess = encryptSecret(refreshed.accessToken);
  if (encryptedAccess) {
    await db
      .update(googleCalendarConnections)
      .set({ accessToken: encryptedAccess, tokenExpiresAt: new Date(now + refreshed.expiresIn * 1000) })
      .where(eq(googleCalendarConnections.id, row.id));
  }

  return refreshed.accessToken;
}

/* ────────────────────────────────────────────────────────────────────────────
   The Calendar API itself
   ──────────────────────────────────────────────────────────────────────────── */

type GoogleEvent = {
  id: string;
  conferenceData?: { entryPoints?: { entryPointType?: string; uri?: string }[] };
};

type CalendarOutcome<T> = { ok: true; data: T } | { ok: false; error: string; status: number | null };

/** One request to the Calendar API. Same two-failure-mode shape as
    `whereby.ts`'s own `request()`: a network/timeout failure, and an
    HTTP-level rejection, each turned into a plain sentence rather than a
    thrown provider error. */
async function calendarRequest<T>(
  accessToken: string,
  path: string,
  init: { method: "POST" | "PATCH" | "DELETE"; body?: unknown },
): Promise<CalendarOutcome<T>> {
  let response: Response;
  try {
    response = await fetch(`${CALENDAR_API_BASE}${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      cache: "no-store",
    });
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    const message =
      name === "TimeoutError" || name === "AbortError"
        ? `Google Calendar did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds.`
        : "Google Calendar could not be reached.";
    return { ok: false, error: message, status: null };
  }

  if (response.status === 204) return { ok: true, data: undefined as T };

  if (!response.ok) {
    const detail = (await response.text().catch(() => "")).slice(0, 300).trim();
    return {
      ok: false,
      error: `Google Calendar answered ${response.status}${detail ? `: ${detail}` : "."}`,
      status: response.status,
    };
  }

  try {
    return { ok: true, data: (await response.json()) as T };
  } catch {
    return { ok: false, error: "Google Calendar returned a body that is not JSON.", status: response.status };
  }
}

function meetLinkFrom(event: GoogleEvent): string | null {
  return event.conferenceData?.entryPoints?.find((point) => point.entryPointType === "video")?.uri ?? null;
}

async function insertCalendarEvent(
  accessToken: string,
  input: {
    summary: string;
    description: string;
    startsAt: Date;
    endsAt: Date;
    timezone: string;
    attendees: { email: string }[];
    requestId: string;
  },
): Promise<{ ok: true; eventId: string; meetLink: string | null } | { ok: false; error: string }> {
  const result = await calendarRequest<GoogleEvent>(accessToken, "/calendars/primary/events?conferenceDataVersion=1", {
    method: "POST",
    body: {
      summary: input.summary,
      description: input.description,
      start: { dateTime: input.startsAt.toISOString(), timeZone: input.timezone },
      end: { dateTime: input.endsAt.toISOString(), timeZone: input.timezone },
      attendees: input.attendees,
      /* A stable requestId, not a fresh random one per attempt: retrying the
         same order session with the same requestId is idempotent on Google's
         side, exactly like the deterministic providerPaymentId derivation
         `fulfilOfferPayment` uses for the same reason. */
      conferenceData: {
        createRequest: { requestId: input.requestId, conferenceSolutionKey: { type: "hangoutsMeet" } },
      },
    },
  });

  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, eventId: result.data.id, meetLink: meetLinkFrom(result.data) };
}

async function patchCalendarEventTime(
  accessToken: string,
  eventId: string,
  input: { startsAt: Date; endsAt: Date; timezone: string },
): Promise<{ ok: true } | { ok: false; error: string; notFound: boolean }> {
  const result = await calendarRequest<GoogleEvent>(accessToken, `/calendars/primary/events/${encodeURIComponent(eventId)}`, {
    method: "PATCH",
    body: {
      start: { dateTime: input.startsAt.toISOString(), timeZone: input.timezone },
      end: { dateTime: input.endsAt.toISOString(), timeZone: input.timezone },
    },
  });

  if (!result.ok) {
    return { ok: false, error: result.error, notFound: result.status === 404 || result.status === 410 };
  }
  return { ok: true };
}

async function deleteCalendarEvent(
  accessToken: string,
  eventId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const result = await calendarRequest<void>(accessToken, `/calendars/primary/events/${encodeURIComponent(eventId)}`, {
    method: "DELETE",
  });

  /* 404/410 means the event is already gone, at Google's own hand or ours -
     that is the outcome a delete wants, not a failure to report. */
  if (!result.ok && result.status !== 404 && result.status !== 410) {
    return { ok: false, error: result.error };
  }
  return { ok: true };
}

/* ────────────────────────────────────────────────────────────────────────────
   The three exports every caller actually uses
   ──────────────────────────────────────────────────────────────────────────── */

export type CalendarEventResult =
  | { status: "ready"; created: boolean; googleEventId: string; googleMeetLink: string | null }
  | { status: "skipped"; reason: string }
  | { status: "unavailable"; error: string };

/**
 * Idempotent create-or-heal for one `order_sessions` row's Calendar event,
 * mirroring `ensureLessonRoom`'s own compare-and-set spirit: only ever
 * creates an event while `google_event_id IS NULL`, and if two calls somehow
 * race, the loser deletes the event it just made rather than overwriting the
 * winner's columns or leaving an orphan booked meeting nobody's row points
 * at.
 *
 * Called after `scheduleOrderSessionAction`'s own transaction has committed
 * (`src/lib/admin-scheduling-actions.ts`). Never throws: a Calendar hiccup
 * must not undo a scheduling decision that is already correctly recorded and
 * ledgered, it should only mean this session has no Meet link yet.
 */
export async function createOrderSessionEvent(orderSessionId: string): Promise<CalendarEventResult> {
  try {
    const db = getDb();
    if (!db) return { status: "unavailable", error: "The database is not configured." };

    const [session] = await db.select().from(orderSessions).where(eq(orderSessions.id, orderSessionId)).limit(1);
    if (!session) return { status: "unavailable", error: "That session could not be found." };

    if (session.status === "cancelled") return { status: "skipped", reason: "This session is cancelled." };

    if (session.googleEventId) {
      return {
        status: "ready",
        created: false,
        googleEventId: session.googleEventId,
        googleMeetLink: session.googleMeetLink,
      };
    }

    const accessToken = await getGoogleAccessToken();
    if (!accessToken) return { status: "skipped", reason: "Google Calendar is not connected." };

    const [order] = await db.select().from(orders).where(eq(orders.id, session.orderId)).limit(1);
    if (!order) return { status: "unavailable", error: "That order could not be found." };

    const [course] = order.courseId
      ? await db.select({ name: courses.name }).from(courses).where(eq(courses.id, order.courseId)).limit(1)
      : [];
    const [student] = order.studentId
      ? await db
          .select({ name: userTable.name, email: userTable.email })
          .from(userTable)
          .where(eq(userTable.id, order.studentId))
          .limit(1)
      : [];
    const [teacher] = await db
      .select({ name: teacherProfiles.displayName, userId: teacherProfiles.userId })
      .from(teacherProfiles)
      .where(eq(teacherProfiles.id, session.teacherProfileId))
      .limit(1);
    const [teacherUser] = teacher
      ? await db.select({ email: userTable.email }).from(userTable).where(eq(userTable.id, teacher.userId)).limit(1)
      : [];

    const attendees = [student?.email, teacherUser?.email]
      .filter((email): email is string => Boolean(email))
      .map((email) => ({ email }));

    const courseName = course?.name ?? "Lesson";
    const created = await insertCalendarEvent(accessToken, {
      summary: `${courseName} - ${order.reference}`,
      description: `Lemon Learning order ${order.reference}${course ? ` (${courseName})` : ""}.\nStudent: ${student?.name ?? "unknown"}\nTeacher: ${teacher?.name ?? "unknown"}`,
      startsAt: session.startsAt,
      endsAt: session.endsAt,
      timezone: session.timezone,
      attendees,
      requestId: session.id,
    });

    if (!created.ok) {
      console.error(`[google-calendar] could not create an event for order session ${orderSessionId}: ${created.error}`);
      return { status: "unavailable", error: created.error };
    }

    const [updated] = await db
      .update(orderSessions)
      .set({ googleEventId: created.eventId, googleMeetLink: created.meetLink })
      .where(and(eq(orderSessions.id, orderSessionId), isNull(orderSessions.googleEventId)))
      .returning();

    if (updated) {
      return { status: "ready", created: true, googleEventId: created.eventId, googleMeetLink: created.meetLink };
    }

    /* Lost the race: something else stored an event id on this row while the
       Calendar API call above was in flight. Never leave the event we just
       made as an orphan nothing points at. */
    const discarded = await deleteCalendarEvent(accessToken, created.eventId);
    if (!discarded.ok) {
      console.error(
        `[google-calendar] lost the race for ${orderSessionId} and could not delete the event we made: ${discarded.error}`,
      );
    }

    const [winner] = await db
      .select({ googleEventId: orderSessions.googleEventId, googleMeetLink: orderSessions.googleMeetLink })
      .from(orderSessions)
      .where(eq(orderSessions.id, orderSessionId))
      .limit(1);

    if (winner?.googleEventId) {
      return { status: "ready", created: false, googleEventId: winner.googleEventId, googleMeetLink: winner.googleMeetLink };
    }
    return { status: "unavailable", error: "This session's calendar event could not be confirmed." };
  } catch (error) {
    console.error(`[google-calendar] createOrderSessionEvent failed for ${orderSessionId}:`, error);
    return { status: "unavailable", error: "The calendar event could not be created just now." };
  }
}

/**
 * Reschedules an existing event's time, or falls back to creating one if this
 * session somehow has none yet. Built to the exact shape
 * BUILD-PLAYBOOK-V2.md section 6.2 asks for; has no caller yet in this
 * session, because no reschedule action exists in `admin-scheduling-actions.ts`
 * for it to be wired into (see this session's own report for that gap).
 */
export async function updateOrderSessionEvent(orderSessionId: string): Promise<CalendarEventResult> {
  try {
    const db = getDb();
    if (!db) return { status: "unavailable", error: "The database is not configured." };

    const [session] = await db.select().from(orderSessions).where(eq(orderSessions.id, orderSessionId)).limit(1);
    if (!session) return { status: "unavailable", error: "That session could not be found." };
    if (session.status === "cancelled") return { status: "skipped", reason: "This session is cancelled." };

    if (!session.googleEventId) return createOrderSessionEvent(orderSessionId);

    const accessToken = await getGoogleAccessToken();
    if (!accessToken) return { status: "skipped", reason: "Google Calendar is not connected." };

    const patched = await patchCalendarEventTime(accessToken, session.googleEventId, {
      startsAt: session.startsAt,
      endsAt: session.endsAt,
      timezone: session.timezone,
    });

    if (!patched.ok) {
      if (patched.notFound) {
        /* The event Google's side held is gone (deleted by hand on Google's
           calendar UI, most likely). Heal by clearing our stale pointer and
           creating a fresh one, the same lazy-heal `ensureLessonRoom` and the
           lesson page already rely on for Whereby. */
        await db
          .update(orderSessions)
          .set({ googleEventId: null, googleMeetLink: null })
          .where(eq(orderSessions.id, orderSessionId));
        return createOrderSessionEvent(orderSessionId);
      }
      console.error(`[google-calendar] could not update the event for order session ${orderSessionId}: ${patched.error}`);
      return { status: "unavailable", error: patched.error };
    }

    return { status: "ready", created: false, googleEventId: session.googleEventId, googleMeetLink: session.googleMeetLink };
  } catch (error) {
    console.error(`[google-calendar] updateOrderSessionEvent failed for ${orderSessionId}:`, error);
    return { status: "unavailable", error: "The calendar event could not be updated just now." };
  }
}

/**
 * Deletes an order session's Calendar event, called after
 * `cancelOrderSessionAction`'s own transaction has committed. No-ops
 * gracefully (returns `ok: true` having done nothing) when there is no event
 * to delete, Calendar is not connected, or the event is already gone -
 * cancellation must never fail or roll back because a calendar tidy-up
 * could not run. Google emails both attendees its own cancellation notice;
 * no separate platform email is sent for that leg.
 */
export async function cancelOrderSessionEvent(orderSessionId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const db = getDb();
    if (!db) return { ok: true };

    const [session] = await db
      .select({ googleEventId: orderSessions.googleEventId })
      .from(orderSessions)
      .where(eq(orderSessions.id, orderSessionId))
      .limit(1);
    if (!session?.googleEventId) return { ok: true };

    const accessToken = await getGoogleAccessToken();
    if (!accessToken) return { ok: true };

    const deleted = await deleteCalendarEvent(accessToken, session.googleEventId);
    if (!deleted.ok) {
      console.error(`[google-calendar] could not cancel the event for order session ${orderSessionId}: ${deleted.error}`);
      return { ok: false, error: deleted.error };
    }

    await db
      .update(orderSessions)
      .set({ googleEventId: null, googleMeetLink: null })
      .where(eq(orderSessions.id, orderSessionId));

    return { ok: true };
  } catch (error) {
    console.error(`[google-calendar] cancelOrderSessionEvent failed for ${orderSessionId}:`, error);
    return { ok: false, error: "The calendar event could not be cancelled just now." };
  }
}

/** Used by the connect route to mint a fresh, single-use CSRF state value. */
export function randomOAuthState(): string {
  return randomBytes(24).toString("hex");
}
