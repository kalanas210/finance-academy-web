import { unreadTotalsForUser } from "@/lib/chat/queries";
import { getCurrentUser } from "@/lib/session";

/**
 * GET /api/chat/unread
 *
 * The two unread counts for the signed-in account, as JSON.
 *
 * It exists because the site header cannot answer the question on the server.
 * The header is a client component and the session cookie is httpOnly, so it
 * genuinely does not know whether anybody is signed in, and making it
 * server-aware would mean reading `cookies()` in the root layout, which opts
 * every marketing route out of static rendering. That is the S2 locked rule, and
 * a badge is not worth it. So the browser asks, on the signed-in routes only,
 * and reads a 401 as "render nothing".
 *
 * Two numbers rather than one, because one account can hold both roles and the
 * two badges live in different places on screen.
 */

export const dynamic = "force-dynamic";

const NO_STORE = {
  "Content-Type": "application/json; charset=utf-8",
  "Cache-Control": "private, no-cache, no-store, max-age=0, must-revalidate",
  Vary: "Cookie",
} as const;

export async function GET(): Promise<Response> {
  /* `getCurrentUser`, not `requireUser`: this is fetched, and a 307 to /login is
     not something `fetch` can act on. 401 rather than 404 here on purpose, since
     the caller is the header asking about its own reader rather than about
     anybody else's row, and "you are signed out" is exactly what it needs. */
  const user = await getCurrentUser();
  if (!user) {
    return new Response(JSON.stringify({ error: "not_signed_in" }), {
      status: 401,
      headers: NO_STORE,
    });
  }

  const totals = await unreadTotalsForUser(user);

  return new Response(JSON.stringify(totals), { status: 200, headers: NO_STORE });
}
