import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Whereby Embedded, and the only place in the app that talks to it.
 *
 * Every other S5 file imports from here: the fulfilment hook that creates a
 * room, the lesson page that heals a missing one, the webhook that records
 * attendance, the admin screen that plays a recording, and the two scheduled
 * jobs. Keeping the HTTP in one module is not tidiness. It is the reason the
 * api key exists in exactly one code path, the reason a timeout is handled the
 * same way whoever asked, and the reason the keyless fallback is a single
 * decision rather than five slightly different ones.
 *
 * The integration degrades the way PayHere and Postgres do (`payhereConfigured`
 * in src/lib/payhere.ts, `dbConfigured` in src/lib/db/index.ts): with no
 * WHEREBY_API_KEY the module hands back clearly marked simulated rooms so a
 * fresh clone can run a booking end to end, and the lesson page renders a
 * labelled placeholder instead of an embed.
 *
 * API reference: https://docs.whereby.com/reference/whereby-rest-api-reference
 */

/* ────────────────────────────────────────────────────────────────────────────
   Configuration
   ──────────────────────────────────────────────────────────────────────────── */

const API_BASE = "https://api.whereby.dev/v1";

/**
 * How long a single Whereby request may take.
 *
 * This runs inside a Stripe webhook's response window and inside a page render,
 * and neither can afford to sit on a hung socket. Ten seconds is generous for a
 * JSON API and still well inside the provider retry windows we live under.
 */
const REQUEST_TIMEOUT_MS = 10_000;

/**
 * Minutes added to the lesson end when setting the room's `endDate`.
 *
 * A locked product decision: the room stays open a quarter of an hour past the
 * scheduled finish so a lesson that starts late, or runs a little over while
 * someone finishes a question, does not have the door shut on it mid sentence.
 * Whereby refuses to create a meeting whose endDate is in the past, and it
 * cannot be changed afterwards, which is why a reschedule has to delete the
 * room and make a new one rather than patch this.
 */
export const ROOM_GRACE_MINUTES = 15;

/**
 * Days a cloud recording is kept before the retention sweep deletes it.
 *
 * Locked decision, and the single definition of it. The sweeper reads it, the
 * fulfilment hook stamps `lesson_sessions.delete_after` from it, and the admin
 * screen quotes it to a reader, so all three can never disagree.
 */
export const RECORDING_RETENTION_DAYS = 30;

/**
 * How far a webhook's signed timestamp may be from our clock, in seconds.
 *
 * A replayed request with a valid signature is still a replay; the timestamp is
 * what makes the signature expire. Five minutes matches the tolerance Stripe
 * uses and leaves room for a VPS whose clock has drifted a little.
 */
const SIGNATURE_TOLERANCE_SECONDS = 300;

/** Marks a meeting id this module invented rather than one Whereby issued. */
export const SIMULATED_MEETING_PREFIX = "simulated-";

/** True when real rooms can be created. Mirrors `payhereConfigured()`. */
export function wherebyConfigured(): boolean {
  return Boolean(process.env.WHEREBY_API_KEY);
}

/**
 * True when incoming webhooks can be verified.
 *
 * Reported separately from the api key because the failure modes are different
 * and both are silent: a key with no webhook secret creates rooms perfectly and
 * then drops every attendance and recording event on the floor, which is
 * exactly the shape of the Stripe key / webhook secret split in /api/status.
 */
export function wherebyWebhookConfigured(): boolean {
  return Boolean(process.env.WHEREBY_WEBHOOK_SECRET);
}

/* ────────────────────────────────────────────────────────────────────────────
   Result types

   Nothing in here throws on a network or API failure. Two of the three callers
   are a webhook handler and a page render: an exception in the first turns a
   good booking into a provider retry, and in the second it replaces a lesson
   the student has already paid for with an error screen. A result the caller
   must look at is harder to ignore than a promise it forgot to catch.
   ──────────────────────────────────────────────────────────────────────────── */

export type WherebyFailure = {
  ok: false;
  /** Reader-safe, already stripped of anything that could carry the api key. */
  error: string;
  /** The HTTP status, or null when the request never got an answer. */
  status: number | null;
  /** Whether trying again later could plausibly succeed. */
  retryable: boolean;
};

export type WherebyOutcome<T> = { ok: true; data: T } | WherebyFailure;

export type WherebyRoom = {
  /** `lesson_sessions.whereby_meeting_id`. */
  meetingId: string;
  /** `lesson_sessions.whereby_room_name`, e.g. "/lemon-abc123". */
  roomName: string;
  /** The student door. `lesson_sessions.room_url`. */
  roomUrl: string;
  /** The teacher door, with host controls. `lesson_sessions.host_room_url`. */
  hostRoomUrl: string;
  /** True when no api key is set and these are placeholders, not a real room. */
  simulated: boolean;
};

export type RecordingAccessLink = {
  /** Short lived and single use. NEVER written to the database or a log. */
  url: string;
  /** When the link stops working, when Whereby tells us. */
  expiresAt: Date | null;
};

/* ────────────────────────────────────────────────────────────────────────────
   The HTTP layer
   ──────────────────────────────────────────────────────────────────────────── */

function failure(error: string, status: number | null, retryable: boolean): WherebyFailure {
  return { ok: false, error, status, retryable };
}

/**
 * One request to Whereby, with the two failure modes a fetch actually has.
 *
 * The api key is read here and nowhere else, and it is never interpolated into
 * an error string, a thrown message or a log line. That matters more than it
 * looks: an unhandled rejection from fetch prints the request init in some
 * runtimes, so the key stays out of anything this function returns or throws.
 */
async function request<T>(
  path: string,
  init: { method: "GET" | "POST" | "DELETE"; body?: unknown },
): Promise<WherebyOutcome<T>> {
  const key = process.env.WHEREBY_API_KEY;
  if (!key) {
    /* Callers are expected to check `wherebyConfigured()` first and take the
       simulated branch. Reaching here means one forgot, so it fails closed
       rather than sending an unauthenticated request. */
    return failure("Whereby is not configured.", null, false);
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method: init.method,
      headers: {
        Authorization: `Bearer ${key}`,
        ...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      /* AbortSignal.timeout rather than a hand rolled controller and setTimeout:
         it clears itself, so a slow response cannot leave a timer holding the
         event loop open after the request has been answered. */
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      /* A server to server call inside a dynamic path. Caching it would be
         meaningless for a POST and actively wrong for an access link. */
      cache: "no-store",
    });
  } catch (error) {
    /* A timeout, a DNS failure or a dropped socket. All of them are worth
       retrying, and none of them tells us anything about the request body. */
    const name = error instanceof Error ? error.name : "";
    const message =
      name === "TimeoutError" || name === "AbortError"
        ? `Whereby did not answer within ${REQUEST_TIMEOUT_MS / 1000} seconds.`
        : "Whereby could not be reached.";
    return failure(message, null, true);
  }

  if (!response.ok) {
    /* Whereby's error bodies are small JSON objects, but a proxy in front of it
       can return a whole HTML page. Read a bounded slice so a 502 from some
       intermediary cannot put a megabyte into the server log. */
    const detail = (await response.text().catch(() => "")).slice(0, 300).trim();
    /* 408, 429 and the 5xx family are the ones a later attempt can win. A 401 or
       a 404 will still be a 401 or a 404 in ten minutes. */
    const retryable = response.status === 408 || response.status === 429 || response.status >= 500;
    return failure(
      `Whereby answered ${response.status}${detail ? `: ${detail}` : "."}`,
      response.status,
      retryable,
    );
  }

  /* 204 on a DELETE. There is no body to parse and none expected. */
  if (response.status === 204) return { ok: true, data: undefined as T };

  try {
    return { ok: true, data: (await response.json()) as T };
  } catch {
    return failure("Whereby returned a body that is not JSON.", response.status, false);
  }
}

/* ────────────────────────────────────────────────────────────────────────────
   Rooms
   ──────────────────────────────────────────────────────────────────────────── */

export type CreateRoomInput = {
  /** `lesson_sessions.id`. Used for the simulated room name and for logging. */
  lessonSessionId: string;
  /** Lesson start, as a UTC instant. */
  startsAt: Date;
  /** Lesson end, as a UTC instant. The room closes ROOM_GRACE_MINUTES later. */
  endsAt: Date;
};

/** Only the fields we rely on. Whereby sends more; extra keys are ignored. */
type MeetingResponse = {
  meetingId?: unknown;
  roomName?: unknown;
  roomUrl?: unknown;
  hostRoomUrl?: unknown;
};

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * Creates the video room for one lesson.
 *
 * Called after the fulfilment transaction has committed, never inside it: a
 * network call has no business holding a database lock, and a room created for
 * a row that then rolls back is a real room at Whereby that nothing will ever
 * clean up.
 *
 * Recording starts automatically the moment the first person arrives. That is
 * the locked safeguarding decision, and it is deliberately not a control anyone
 * in the call can forget to press. The lesson page carries a permanent notice
 * saying so, consent is collected at signup and again in the parental consent.
 *
 * `hostRoomUrl` has to be asked for by name: Whereby omits it from the response
 * unless it appears in `fields`, and without it the teacher would join through
 * the same door as the student with no host controls at all.
 */
export async function createRoom(input: CreateRoomInput): Promise<WherebyOutcome<WherebyRoom>> {
  if (!wherebyConfigured()) return { ok: true, data: simulatedRoom(input.lessonSessionId) };

  const endDate = new Date(input.endsAt.getTime() + ROOM_GRACE_MINUTES * 60_000);

  const result = await request<MeetingResponse>("/meetings", {
    method: "POST",
    body: {
      /* Whereby takes the end as an ISO instant and refuses one in the past.
         A start date is deliberately not sent: a room that only opens on the
         scheduled minute cannot be tested, and cannot be entered by a teacher
         who wants to be set up early. The lesson page is the gate on who may
         join and when, not the room's own lifetime. */
      endDate: endDate.toISOString(),
      /* Cloud recording, stored by Whereby. We keep no bucket of our own, so
         there is no `destination` to configure; admins play recordings through
         a short lived access link and no copy ever lands on our disk. */
      recording: { type: "cloud", startTrigger: "automatic" },
      /* Without this the host url is simply absent from the response. */
      fields: ["hostRoomUrl"],
    },
  });

  if (!result.ok) return result;

  const meetingId = str(result.data.meetingId);
  const roomUrl = str(result.data.roomUrl);
  const hostRoomUrl = str(result.data.hostRoomUrl);
  const roomName = str(result.data.roomName);

  /* A 200 whose body is missing the parts we store would otherwise be written
     to the row as nulls and read back later as "no room yet", and the healing
     path would then create a fresh real room on every page view. */
  if (!meetingId || !roomUrl || !hostRoomUrl) {
    return failure("Whereby created a meeting without the fields we need.", 200, false);
  }

  return {
    ok: true,
    data: { meetingId, roomName: roomName ?? "", roomUrl, hostRoomUrl, simulated: false },
  };
}

/**
 * The keyless room.
 *
 * Deliberately not a plausible looking whereby.com url. It uses the reserved
 * `.invalid` domain so that nothing, in any environment, can resolve it or
 * frame it by accident; the lesson page checks `isSimulatedRoom` and renders a
 * labelled placeholder instead of an embed. The prefix on the meeting id is
 * what makes that check possible from the database row alone.
 */
function simulatedRoom(lessonSessionId: string): WherebyRoom {
  const roomName = `/lemon-simulated-${lessonSessionId.slice(0, 8)}`;
  return {
    meetingId: `${SIMULATED_MEETING_PREFIX}${lessonSessionId}`,
    roomName,
    roomUrl: `https://simulated.lemonlearning.invalid${roomName}`,
    hostRoomUrl: `https://simulated.lemonlearning.invalid${roomName}?host=1`,
    simulated: true,
  };
}

/** Whether a stored meeting id came from the keyless fallback. */
export function isSimulatedRoom(meetingId: string | null | undefined): boolean {
  return Boolean(meetingId?.startsWith(SIMULATED_MEETING_PREFIX));
}

/**
 * Deletes a meeting.
 *
 * Needed in three places, all of them about not leaving a joinable room behind:
 * a cancelled lesson, a rescheduled one whose `endDate` was baked for the old
 * time, and the loser of a race where two writers each created a room and only
 * one of them could store it.
 *
 * A 404 counts as success. The caller wants the room gone, and a room that was
 * never there, or that Whereby has already expired and cleaned up, satisfies
 * that just as well as one we deleted ourselves.
 */
export async function deleteMeeting(
  meetingId: string,
): Promise<WherebyOutcome<{ deleted: boolean }>> {
  /* A simulated room exists only as text in our own database. There is nothing
     at Whereby to delete, and asking would be an authenticated request for an
     id Whereby never issued. */
  if (isSimulatedRoom(meetingId)) return { ok: true, data: { deleted: false } };

  /* No key, no deletion, and saying otherwise would be a lie with consequences.
     A real meeting id can only exist on a row because a key was configured when
     it was created, so reaching here means the key has since been rotated out
     or a deploy failed to load the env file. Answering "ok" would tell the
     caller a live room had been shut when it is still open. Retryable, so the
     work comes back round once somebody notices the key is missing. */
  if (!wherebyConfigured()) {
    return failure("Whereby is not configured, so the meeting could not be deleted.", null, true);
  }

  const result = await request<unknown>(`/meetings/${encodeURIComponent(meetingId)}`, {
    method: "DELETE",
  });
  if (!result.ok && result.status === 404) return { ok: true, data: { deleted: false } };
  if (!result.ok) return result;
  return { ok: true, data: { deleted: true } };
}

/* ────────────────────────────────────────────────────────────────────────────
   Recordings
   ──────────────────────────────────────────────────────────────────────────── */

/**
 * Deletes one cloud recording, permanently.
 *
 * The retention sweep calls this thirty days after a lesson, and an admin can
 * call it sooner. A 404 is success for the same reason it is on a meeting: the
 * job of this function is that the recording is not there afterwards.
 *
 * The caller must stamp `lesson_sessions.recording_deleted_at` only on a
 * successful result. Stamping it on a failure would make the next sweep skip a
 * recording that is still sitting in Whereby's store.
 *
 * Which is exactly why an unconfigured install is a FAILURE here and not a
 * quiet success. Every caller treats `ok` as "the recording is gone" and stamps
 * the row accordingly; because the sweep's own query then skips anything with
 * `recording_deleted_at` set, one nightly run with the key missing would end
 * the thirty day promise for every due recording, permanently, while the admin
 * screen and the audit log both said they had been deleted on schedule.
 */
export async function deleteRecording(
  recordingId: string,
): Promise<WherebyOutcome<{ deleted: boolean }>> {
  if (!wherebyConfigured()) {
    return failure("Whereby is not configured, so the recording could not be deleted.", null, true);
  }

  const result = await request<unknown>(`/recordings/${encodeURIComponent(recordingId)}`, {
    method: "DELETE",
  });
  if (!result.ok && result.status === 404) return { ok: true, data: { deleted: false } };
  if (!result.ok) return result;
  return { ok: true, data: { deleted: true } };
}

type AccessLinkResponse = { accessLink?: unknown; url?: unknown; expiresAt?: unknown };

/**
 * A short lived link to play one recording.
 *
 * Fetched at the moment an admin presses play and never stored: not in the
 * database, not in a cache, not in a log. A recording of a child in a lesson is
 * the most sensitive thing this system holds, and a link with a long life in a
 * table is a link that outlives the reason it was issued. Every call site must
 * write an `audit_log` row naming the admin who asked.
 */
export async function getRecordingAccessLink(
  recordingId: string,
): Promise<WherebyOutcome<RecordingAccessLink>> {
  if (!wherebyConfigured()) {
    return failure("Whereby is not configured, so recordings cannot be played.", null, false);
  }

  const result = await request<AccessLinkResponse>(
    `/recordings/${encodeURIComponent(recordingId)}/access-link`,
    { method: "GET" },
  );
  if (!result.ok) return result;

  /* Whereby has answered with both key names across versions of this endpoint,
     and reading only one of them would turn a working recording into a broken
     play button that nothing in the logs explains. */
  const url = str(result.data.accessLink) ?? str(result.data.url);
  if (!url) return failure("Whereby returned no access link for that recording.", 200, false);

  const rawExpiry = str(result.data.expiresAt);
  const expiresAt = rawExpiry ? new Date(rawExpiry) : null;

  return {
    ok: true,
    data: {
      url,
      expiresAt: expiresAt && !Number.isNaN(expiresAt.getTime()) ? expiresAt : null,
    },
  };
}

/* ────────────────────────────────────────────────────────────────────────────
   Webhook signatures
   ──────────────────────────────────────────────────────────────────────────── */

export type SignatureCheck =
  | { ok: true }
  | {
      ok: false;
      reason: "not_configured" | "missing_header" | "malformed_header" | "stale" | "mismatch";
    };

/**
 * Verifies the `whereby-signature` header on an incoming webhook.
 *
 * The header is `t=<unix seconds>,v1=<hex hmac>`, and v1 is HMAC-SHA256 of
 * `${t}.${rawBody}` under the webhook secret. Three details are load bearing:
 *
 *  - `rawBody` must be the exact bytes Whereby sent, read once with
 *    `await request.text()` before anything parses them. Re-serialising a
 *    parsed object changes key order and whitespace, and the signature will
 *    then never match again.
 *  - The comparison is constant time. A plain `===` on a hex string leaks how
 *    many leading characters were right, which is enough to forge a signature
 *    one byte at a time given enough attempts.
 *  - The timestamp is checked. Without it a signature stays valid forever, and
 *    a captured request could be replayed to fabricate attendance months later.
 *
 * Returns a reason rather than a bare false, so the route can log which of the
 * five things went wrong without logging the header itself.
 */
export function verifyWebhookSignature(
  rawBody: string,
  header: string | null | undefined,
  secret: string | null | undefined,
  now: Date = new Date(),
): SignatureCheck {
  if (!secret) return { ok: false, reason: "not_configured" };
  if (!header) return { ok: false, reason: "missing_header" };

  let timestamp: string | null = null;
  let provided: string | null = null;

  for (const part of header.split(",")) {
    const [rawKey, ...rest] = part.split("=");
    const key = rawKey?.trim();
    /* Rejoined, because a base64 scheme in some future version would contain
       its own "=" padding and splitting on the first one only is the habit
       that breaks silently the day that happens. */
    const value = rest.join("=").trim();
    if (key === "t") timestamp = value;
    /* Only v1 is recognised. A new scheme would arrive under a new key, and
       accepting an unknown one is accepting an unverified request. */
    if (key === "v1") provided = value;
  }

  if (!timestamp || !provided) return { ok: false, reason: "malformed_header" };

  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds)) return { ok: false, reason: "malformed_header" };

  /* Hex, and exactly the length of a SHA-256 digest. Checked before the compare
     so that timingSafeEqual, which throws on differing lengths, cannot be used
     as a length oracle by sending a deliberately short signature. */
  if (!/^[0-9a-f]{64}$/i.test(provided)) return { ok: false, reason: "malformed_header" };

  /* Absolute difference, so a request stamped in the future is rejected too. A
     clock ahead of ours is either skew or a sender choosing its own timestamp,
     and neither is a reason to widen the window in one direction only. */
  const skew = Math.abs(Math.floor(now.getTime() / 1000) - seconds);
  if (skew > SIGNATURE_TOLERANCE_SECONDS) return { ok: false, reason: "stale" };

  const expected = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest();
  const given = Buffer.from(provided, "hex");
  if (expected.length !== given.length) return { ok: false, reason: "mismatch" };
  if (!timingSafeEqual(expected, given)) return { ok: false, reason: "mismatch" };

  return { ok: true };
}

/* ────────────────────────────────────────────────────────────────────────────
   Per viewer join metadata

   Whereby echoes whatever `metadata` a client joined with back in the
   `room.client.joined` webhook. That is the only way our own user id can reach
   an attendance row: the room url stored on the session row is the same for
   every student, and Whereby has no idea who any of them are.
   ──────────────────────────────────────────────────────────────────────────── */

export type ViewerRole = "student" | "teacher" | "admin";

export type ViewerMetadata = {
  /** `user.id`. */
  userId: string;
  role: ViewerRole;
};

/**
 * Whereby caps the metadata parameter's length. The payload is deliberately two
 * short keys, so a long user id cannot push it over the cap and get silently
 * dropped, which would look exactly like a student who never turned up.
 */
const MAX_METADATA_LENGTH = 500;

/**
 * Adds this viewer's identity to a room url, at render time, per person.
 *
 * The url stored on the row stays anonymous; the identity is added only to the
 * copy handed to one signed-in reader. `displayName` goes with it so the
 * teacher sees a name in the call rather than "Guest", and so an attendance row
 * can still be read by a human when the user id is missing.
 *
 * This never invents a role. The lesson page has already decided whether this
 * reader is the student, the teacher or an admin, and passes that decision in.
 */
export function roomUrlForViewer(
  roomUrl: string,
  viewer: { userId: string; role: ViewerRole; displayName?: string | null },
): string {
  const metadata = JSON.stringify({ userId: viewer.userId, role: viewer.role });

  let url: URL;
  try {
    url = new URL(roomUrl);
  } catch {
    /* A malformed stored url is a bug worth surfacing as a broken embed rather
       than a crashed page. Handing it back unchanged does exactly that. */
    return roomUrl;
  }

  if (metadata.length <= MAX_METADATA_LENGTH) url.searchParams.set("metadata", metadata);
  if (viewer.displayName) url.searchParams.set("displayName", viewer.displayName.slice(0, 60));

  return url.toString();
}

/**
 * The same room url, in the form Whereby will render inside an iframe.
 *
 * Whereby Embedded needs the `embed` flag on the url before it will run in
 * embedded mode; without it the room is the full standalone product, which is
 * not built to sit in someone else's frame. The failure is quiet rather than
 * loud, which is what makes this worth a function of its own: the frame loads,
 * `onLoad` fires, the "connecting" overlay clears, and the student sits looking
 * at a box with no lesson in it. Whereby's own `<whereby-embed>` web component
 * adds the same flag for you; we mount a plain iframe, so we add it ourselves.
 *
 * Only the framed copy gets it. The "open it in a new tab" fallback beside the
 * frame is a top-level window, where the standalone room is the right product
 * and the pre-call screen is a feature rather than a thing in the way.
 */
export function embedRoomUrl(roomUrl: string): string {
  let url: URL;
  try {
    url = new URL(roomUrl);
  } catch {
    return roomUrl;
  }

  if (url.searchParams.has("embed")) return url.toString();
  url.searchParams.set("embed", "");

  /* `searchParams.set` can only write `embed=`, and Whereby documents the flag
     as bare `embed`. Both spellings parse for a reader that checks presence,
     but the documented one is the one that is guaranteed to, so the trailing
     `=` is trimmed back off rather than left to chance. */
  return url.toString().replace(/([?&])embed=(?=&|$)/, "$1embed");
}

/**
 * Reads the metadata back off a webhook event.
 *
 * Everything here arrived from the internet, so nothing is trusted: the shape
 * is checked, the role is checked against the three we issue, and anything else
 * reads as null. A null is not an error. It means the attendance row is written
 * without a user id, which is honestly all we know about that participant.
 */
export function parseViewerMetadata(raw: unknown): ViewerMetadata | null {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_METADATA_LENGTH) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }

  if (typeof parsed !== "object" || parsed === null) return null;

  const candidate = parsed as { userId?: unknown; role?: unknown };
  const userId = str(candidate.userId);
  const role = candidate.role;
  if (!userId) return null;
  if (role !== "student" && role !== "teacher" && role !== "admin") return null;

  return { userId, role };
}
