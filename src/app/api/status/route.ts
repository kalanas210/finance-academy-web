import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { chatBusStatus } from "@/lib/chat/bus";
import { dbConfigured, getDb } from "@/lib/db";
import {
  stripeConfigured,
  stripeMode,
  stripePublishableKey,
  stripeWebhookConfigured,
} from "@/lib/stripe";

export const dynamic = "force-dynamic";

/**
 * GET /api/status
 *
 * Which integrations are wired up. Booleans and mode names only, no keys and no
 * error details, so it is safe to hit from a browser while setting credentials
 * up on a fresh machine or a new deployment.
 *
 * The Whereby block that used to live here is gone with the flow it described
 * (S12): video for a scheduled `order_sessions` row now comes from Google
 * Calendar/Meet, connected once from `/admin/settings/google` rather than
 * reported through env-var presence here. The `scheduledJobs` block is gone
 * too (S12 slice 4): custom offers were the last in-process cron job, and with
 * them gone there is nothing left for `src/lib/jobs/scheduler.ts` to run,
 * which is why that file no longer exists either. The `payhere` and `paypal`
 * blocks are gone for the same reason as each other (S12): both providers, and
 * the old gig/group/offer checkout flow they served, are retired outright -
 * this platform is Stripe-only plus bank transfer from here on.
 *
 * The half-configured Stripe case is worth the extra field it costs. A secret
 * key with no webhook secret can charge a student's card and then have no way
 * to verify the message that says so, which means money moves and no booking is
 * ever created. Reporting the two separately makes that state visible before it
 * costs anyone a lesson.
 */

/** A real query, because a URL being set says nothing about Postgres answering. */
async function databaseReachable(): Promise<boolean> {
  const db = getDb();
  if (!db) return false;

  try {
    await db.execute(sql`select 1`);
    return true;
  } catch (error) {
    /* Logged rather than returned: the message can carry the connection string,
       and this endpoint is public. */
    console.warn("[status] database unreachable:", error instanceof Error ? error.message : error);
    return false;
  }
}

function missing(...keys: string[]): string[] {
  return keys.filter((key) => !process.env[key]);
}

export async function GET() {
  const database = dbConfigured();
  const stripe = stripeConfigured();
  const stripeWebhook = stripeWebhookConfigured();

  const reachable = database ? await databaseReachable() : false;
  const chat = chatBusStatus();

  return NextResponse.json({
    database: {
      configured: database,
      reachable,
      missing: missing("DATABASE_URL"),
      effect: !database
        ? "The site runs and every marketing page renders, but nothing is saved and nobody can sign in."
        : reachable
          ? "Accounts, teacher profiles, availability and bookings are all live."
          : "The database is configured but not answering. Check that the container is running.",
    },
    stripe: {
      configured: stripe,
      webhookConfigured: stripeWebhook,
      publishableKey: Boolean(stripePublishableKey()),
      mode: stripe ? stripeMode() : null,
      missing: missing(
        "STRIPE_SECRET_KEY",
        "STRIPE_WEBHOOK_SECRET",
        "NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY",
      ),
      effect: !stripe
        ? "Card checkout runs in a labelled simulated mode. No card is charged and no money moves, and the booking is still created for real."
        : !stripeWebhook
          ? "Cards can be charged but the confirmation cannot be verified, so no booking will be created. Set the webhook secret before taking a real payment."
          : "Card checkout is live for New Zealand, Australia and the rest of the world.",
    },
    chat: {
      /* Live delivery, not configuration: chat needs no key at all, so the only
         question worth asking is whether THIS process is actually hearing the
         database. `listening: false` while `subscribers` is above zero is the
         state that matters, and it is the one a support question that starts
         "chat is not updating for me" is really about. Every open stream still
         falls back to a ten second poll, so it degrades rather than breaks.
         `connects` above one is not a fault, it is the reconnect working: each
         one broadcasts a resync so nothing sent during the gap is lost. */
      listening: chat.listening,
      subscribers: chat.subscribers,
      connects: chat.connects,
      connectedAt: chat.connectedAt,
      /* Payloads this build could not parse. Non-zero during a rolling deploy,
         when an older process is briefly notifying on the same channel, and a
         sign of something worth reading otherwise. */
      dropped: chat.dropped,
      effect: !database
        ? "No database, so there is no LISTEN connection and nothing to deliver."
        : chat.listening
          ? "Messages appear live. Every open conversation is fed by this process's Postgres listener."
          : chat.subscribers > 0
            ? "The listener is not connected, so open conversations are falling back to a ten second poll. Messages still arrive, a few seconds late."
            : "Nobody is reading a conversation on this process yet. The listener opens with the first one.",
    },
  });
}
