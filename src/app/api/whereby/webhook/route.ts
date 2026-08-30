import { recordJoin, recordLeave, resolveLessonSession } from "@/lib/lessons/attendance";
import { recordRecordingEvent } from "@/lib/lessons/recordings";
import { parseViewerMetadata, verifyWebhookSignature } from "@/lib/whereby";

export const dynamic = "force-dynamic";

/**
 * POST /api/whereby/webhook
 *
 * Everything we ever learn about what happened inside a lesson. Whereby tells
 * us who arrived, who left, and what became of the recording; the browser tells
 * us nothing, because a page that reported its own attendance would be a page a
 * student could lie to.
 *
 * Three rules run through this file, and two of them are borrowed from the
 * Stripe webhook next door because they are the same rules.
 *
 * The RAW body. `await request.text()` runs first and exactly once, and the
 * parsed object comes from the verified string afterwards. The signature covers
 * the exact bytes Whereby sent, so parsing first and re-serialising produces a
 * payload that can never verify again: key order, whitespace and number
 * formatting all move. There is no `bodyParser` switch to turn off in the App
 * Router. Reading the text IS the raw body. (PayHere's handler uses
 * `formData()` instead, because PayHere signs named fields rather than the
 * body. The two are not one pattern to copy blindly.)
 *
 * Status codes are instructions to Whereby. A 400 says the signature was wrong,
 * so do not bother trying again. A 503 says we are not configured to verify
 * anything yet, which is a real fault worth retrying past. Everything after a
 * good signature answers 200, including event types we do not handle and rooms
 * we do not recognise, because no amount of retrying turns somebody else's room
 * into one of our lessons.
 *
 * Nothing here throws. Both attendance writers and the recording writer swallow
 * their own failures, so one malformed event cannot poison the endpoint for the
 * lesson happening after it.
 */

/**
 * The payload, as far as we are willing to believe it.
 *
 * Every field is `unknown` and narrowed at the point of use. This arrived from
 * the internet: it has a valid signature, which says Whereby sent it, and says
 * nothing at all about the shape of what Whereby sent this month.
 */
type WherebyWebhookEvent = {
  id?: unknown;
  type?: unknown;
  createdAt?: unknown;
  data?: {
    roomName?: unknown;
    meetingId?: unknown;
    roomSessionId?: unknown;
    clientId?: unknown;
    displayName?: unknown;
    metadata?: unknown;
    recordingId?: unknown;
    numClients?: unknown;
    /* Whereby has stamped the event at both levels across versions. Reading
       both is one line and removes a class of attendance rows that would
       otherwise all be stamped with our own receipt time. */
    createdAt?: unknown;
  };
};

/** A non-empty string, or null. Used on every field we read off the payload. */
function str(value: unknown): string | null {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/**
 * When the event says it happened, or when we received it.
 *
 * Whereby's timestamp is the one that belongs on an attendance row: our own
 * clock records when a retry reached us, which for a delivery that spent ten
 * minutes in a queue would put a student in the room ten minutes after they
 * actually joined.
 */
function eventTime(event: WherebyWebhookEvent): Date {
  const raw = str(event.createdAt) ?? str(event.data?.createdAt);
  if (raw) {
    const parsed = new Date(raw);
    if (!Number.isNaN(parsed.getTime())) return parsed;
  }
  return new Date();
}

export async function POST(request: Request): Promise<Response> {
  const rawBody = await request.text();

  const check = verifyWebhookSignature(
    rawBody,
    request.headers.get("whereby-signature"),
    process.env.WHEREBY_WEBHOOK_SECRET,
  );

  if (!check.ok) {
    if (check.reason === "not_configured") {
      console.error(
        "[whereby] WHEREBY_WEBHOOK_SECRET is not set, so attendance and recording events cannot be verified and are being dropped.",
      );
      return new Response("Not configured", { status: 503 });
    }
    /* The reason only. Never the header and never the body: one is a signature
       an attacker would like confirmed, the other is a room full of children. */
    console.warn(`[whereby] rejected a webhook: ${check.reason}`);
    return new Response("Bad signature", { status: 400 });
  }

  let event: WherebyWebhookEvent;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (typeof parsed !== "object" || parsed === null) throw new Error("not an object");
    event = parsed as WherebyWebhookEvent;
  } catch {
    return new Response("Bad payload", { status: 400 });
  }

  const type = str(event.type);
  if (!type) {
    console.warn("[whereby] a signed event arrived with no type.");
    return Response.json({ ok: true });
  }

  try {
    await handle(type, event);
  } catch (error) {
    /* Defence in depth. Every handler below already promises not to throw, and
       if one ever does the answer is still 200: the signature was good, we have
       the event, and asking Whereby to redeliver a payload our own code cannot
       process would just repeat the failure every few minutes. */
    console.error(`[whereby] handling ${type} failed:`, error);
  }

  return Response.json({ ok: true });
}

async function handle(type: string, event: WherebyWebhookEvent): Promise<void> {
  const data = event.data ?? {};
  const at = eventTime(event);

  switch (type) {
    case "room.client.joined": {
      const session = await resolveLessonSession({
        roomName: str(data.roomName),
        meetingId: str(data.meetingId),
      });
      if (!session) return unknownRoom(type, data);

      const clientId = str(data.clientId);
      if (!clientId) {
        console.warn(`[whereby] ${type} on session ${session.id} carried no client id.`);
        return;
      }

      /* Our own user id only ever travels in the join metadata, because the
         room url on the session row is the same for every student and Whereby
         has no idea who any of them are. A join without it is an honest "we do
         not know who this was", not an error: the row is written anyway, so a
         lesson with somebody unidentified in it is visible rather than silent.

         What comes out of here is a CLAIM, not an identity. The metadata sits
         in the room url, which is in the page source, so anyone can rejoin
         carrying somebody else's id. `recordJoin` checks the claim against the
         bookings and the teacher on this lesson before it writes anything, and
         records an unrecognised one as an unidentified participant. */
      const viewer = parseViewerMetadata(data.metadata);

      await recordJoin({
        lessonSessionId: session.id,
        clientId,
        userId: viewer?.userId ?? null,
        role: viewer?.role ?? "student",
        displayName: str(data.displayName),
        at,
      });
      return;
    }

    case "room.client.left": {
      const session = await resolveLessonSession({
        roomName: str(data.roomName),
        meetingId: str(data.meetingId),
      });
      if (!session) return unknownRoom(type, data);

      const clientId = str(data.clientId);
      if (!clientId) {
        console.warn(`[whereby] ${type} on session ${session.id} carried no client id.`);
        return;
      }

      const viewer = parseViewerMetadata(data.metadata);

      await recordLeave({
        lessonSessionId: session.id,
        clientId,
        at,
        userId: viewer?.userId ?? null,
        role: viewer?.role ?? null,
        displayName: str(data.displayName),
      });
      return;
    }

    /* Whereby has shipped several names for "the recording is done" and the set
       is not stable across API versions. Listing the ones we have seen, and
       treating anything unrecognised as an event to log rather than guess at,
       is the difference between a recording we can find in thirty days and one
       nobody can account for. */
    case "recording.started":
      await recordingEvent(type, data, "started", at);
      return;

    case "recording.ready":
    case "recording.finished":
    case "recording.available":
      await recordingEvent(type, data, "available", at);
      return;

    case "recording.failed":
    case "recording.error":
      await recordingEvent(type, data, "failed", at);
      return;

    default:
      console.info(`[whereby] ignoring an unhandled event type: ${type}`);
  }
}

async function recordingEvent(
  type: string,
  data: NonNullable<WherebyWebhookEvent["data"]>,
  status: "started" | "available" | "failed",
  at: Date,
): Promise<void> {
  const session = await resolveLessonSession({
    roomName: str(data.roomName),
    meetingId: str(data.meetingId),
  });
  if (!session) return unknownRoom(type, data);

  await recordRecordingEvent({
    lessonSessionId: session.id,
    recordingId: str(data.recordingId),
    status,
    at,
  });
}

/**
 * A signed event for a room that is not one of ours.
 *
 * Ordinary, not alarming: a room made by hand in the Whereby dashboard, or a
 * lesson whose room was released by a cancellation while somebody was still
 * inside it. Logged at info so it is findable, and answered 200 so Whereby
 * stops asking.
 */
function unknownRoom(type: string, data: NonNullable<WherebyWebhookEvent["data"]>): void {
  console.info(`[whereby] ${type} for a room we do not recognise: ${str(data.roomName) ?? "unnamed"}`);
}
