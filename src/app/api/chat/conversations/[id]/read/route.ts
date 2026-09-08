import { asViewer } from "@/lib/chat/access";
import { markConversationRead } from "@/lib/chat/messages";
import { getCurrentUser } from "@/lib/session";

/**
 * POST /api/chat/conversations/[id]/read
 *
 * Moves the caller's own read marker to now.
 *
 * A route rather than a Server Action because the thread marks itself read while
 * the reader is looking at it, including after a live event has appended a
 * message they can already see. An action would revalidate the page underneath
 * them and scroll a conversation they are in the middle of reading.
 *
 * An admin caller succeeds and changes nothing. Reading is not participating,
 * and a marker an admin moved would later read as "the student had seen this",
 * which is a sentence a safeguarding review should never be told by mistake.
 * `markConversationRead` owns that; this route only carries the request.
 */

export const dynamic = "force-dynamic";

const NO_STORE = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
  Vary: "Cookie",
} as const;

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;

  const user = await getCurrentUser();
  if (!user) {
    return new Response(JSON.stringify({ error: "not_signed_in" }), {
      status: 401,
      headers: NO_STORE,
    });
  }

  /* `asViewer`: this is the public session, and since S13 a public account is
     never an administrator. `markConversationRead`'s admin no-op stays where it
     is, guarding the rule rather than this one caller. */
  const result = await markConversationRead({ conversationId: id, user: asViewer(user) });
  if (!result.ok) {
    return new Response(JSON.stringify({ error: "not_found" }), {
      status: 404,
      headers: NO_STORE,
    });
  }

  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: NO_STORE });
}
