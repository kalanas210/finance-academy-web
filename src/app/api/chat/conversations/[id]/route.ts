import { asViewer } from "@/lib/chat/access";
import { auditConversationView } from "@/lib/chat/admin-queries";
import { threadForViewer } from "@/lib/chat/queries";
import { getCurrentUser } from "@/lib/session";

/**
 * GET /api/chat/conversations/[id]
 *
 * One thread, as the JSON the thread component already renders from.
 *
 * This is what a live event turns into. The stream carries ids only, meaning
 * "something changed here, ask if you are allowed to", and this is the asking:
 * the participant check, the blocked-message filter and the unread rule all get
 * their say on the way back, exactly as they do on the server-rendered page. A
 * client that trusted the event itself would be a second, weaker copy of three
 * rules that already have one place each.
 *
 * `threadForViewer` answers null for both "no such conversation" and "you are
 * nobody in it", and both become the same 404. A 403 on a real id and a 404 on
 * an invented one would confirm which conversations exist.
 */

export const dynamic = "force-dynamic";

const NO_STORE = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
  Vary: "Cookie",
} as const;

/* `params` is written out rather than taken from the generated RouteContext
   helper. That helper is built from the routes the dev server has already
   compiled, and a brand new route has not been compiled the first time anybody
   type-checks it. */
export async function GET(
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

  /* `asViewer`, because `getCurrentUser()` reads the PUBLIC session and, since
     S13, a public account cannot be an administrator: they are rows in
     `admin_users` behind a separate Better Auth instance. The admin branch below
     therefore cannot fire from this route any more. It is kept rather than
     deleted because the promise it keeps is the one `/privacy` makes out loud,
     and the day an admin-session door onto this handler is added it must find
     the audit write already here rather than needing it remembered. */
  const thread = await threadForViewer(id, asViewer(user));
  if (!thread) {
    return new Response(JSON.stringify({ error: "not_found" }), {
      status: 404,
      headers: NO_STORE,
    });
  }

  /*
   * An admin reading somebody else's thread is recorded here too, not only on
   * the oversight page.
   *
   * `threadForViewer` gives an admin the observer role on any conversation and
   * drops the blocked-message filter, so this plain GET returns a complete
   * thread with every held-back body in it. `/privacy` promises on a public page
   * that every admin opening a conversation is written to a permanent record;
   * this route served that read and wrote nothing, which made the promise false
   * on the one path that needs no page at all. Awaited rather than deferred,
   * because a view that was not logged must not happen: the same rule S5's
   * recording player follows.
   *
   * An admin who is genuinely the student or the teacher in the thread reads as
   * that participant (roles are tested in order of closeness) and writes no row,
   * which is right: they are reading their own messages.
   *
   * S13 note: all of the above describes a route an administrator can no longer
   * reach, because this handler reads the public session and administrators do
   * not have one. The branch is left standing rather than deleted because the
   * hole it closed was real and the shape of it has not changed - the day this
   * handler learns to answer an admin session, the audit write has to already
   * be here rather than be remembered.
   */
  if (thread.role === "admin") {
    await auditConversationView({ adminId: user.id, thread, via: "api" });
  }

  return new Response(JSON.stringify(thread), { status: 200, headers: NO_STORE });
}
