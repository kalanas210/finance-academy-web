import { NextResponse } from "next/server";
import { toNextJsHandler } from "better-auth/next-js";
import { auth } from "@/lib/auth";

/**
 * Every Better Auth endpoint lives under /api/auth, with one exception.
 *
 * Better Auth's own POST /api/auth/sign-up/email creates an account from
 * nothing but a name, an email and a password. That is one HTTP call around
 * the entire age gate: no date of birth, no consent row, and an account that
 * defaults to active. A nine-year-old, or anyone scripting against the site,
 * could hold a working account.
 *
 * So the endpoint is closed to the network. Accounts are created only by
 * signupAction in src/lib/auth-actions.ts, which runs the gate first and then
 * calls auth.api.signUpEmail() in process. That call is a function call on the
 * auth instance, not an HTTP request, so it never passes through here and is
 * unaffected.
 *
 * Note this is separate from the `input: false` fields in src/lib/auth.ts.
 * Those stop a request setting its own role flags or consent state, which
 * Better Auth does reject with FIELD_NOT_ALLOWED. They do not stop a request
 * simply omitting a date of birth, which is what this block is for.
 */

const handlers = toNextJsHandler(auth);

const CLOSED = ["/api/auth/sign-up/email"];

function isClosed(request: Request) {
  const path = new URL(request.url).pathname.toLowerCase().replace(/\/+$/, "");
  return CLOSED.includes(path);
}

export async function POST(request: Request) {
  if (isClosed(request)) {
    return NextResponse.json(
      { message: "Accounts are created through the sign up page.", code: "SIGN_UP_CLOSED" },
      { status: 404 },
    );
  }
  return handlers.POST(request);
}

export const GET = handlers.GET;
