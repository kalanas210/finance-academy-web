import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { chatBusStatus } from "@/lib/chat/bus";
import { dbConfigured, getDb } from "@/lib/db";
import { isSandbox, payhereConfigured } from "@/lib/payhere";
import { paypalConfigured, paypalMode, paypalWebhookConfigured } from "@/lib/paypal";
import {
  stripeConfigured,
  stripeMode,
  stripePublishableKey,
  stripeWebhookConfigured,
} from "@/lib/stripe";
import { wherebyConfigured, wherebyWebhookConfigured } from "@/lib/whereby";

export const dynamic = "force-dynamic";

/**
 * GET /api/status
 *
 * Which integrations are wired up. Booleans and mode names only, no keys and no
 * error details, so it is safe to hit from a browser while setting credentials
 * up on a fresh machine or a new deployment.
 *
 * The Google Calendar block that used to live here has gone with the flow it
 * described: bookings create no calendar event and no meeting link, and the
 * locked decision is that lessons run on Whereby inside the site rather than on
 * any external Meet or Zoom link.
 *
 * The half-configured Stripe case is worth the extra field it costs. A secret
 * key with no webhook secret can charge a student's card and then have no way
 * to verify the message that says so, which means money moves and no booking is
 * ever created. Reporting the two separately makes that state visible before it
 * costs anyone a lesson.
 *
 * Whereby has exactly the same shape of trap, which is why it is reported the
 * same way. An api key with no webhook secret creates rooms perfectly well and
 * then refuses every event Whereby sends back, so attendance is never recorded
 * and a recording's id never lands on the lesson. Nothing looks broken until
 * somebody asks who was in a lesson and there is no answer.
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
  const paypal = paypalConfigured();
  const paypalWebhook = paypalWebhookConfigured();
  const payhere = payhereConfigured();
  const whereby = wherebyConfigured();
  const wherebyWebhook = wherebyWebhookConfigured();
  const cronSecret = Boolean(process.env.CRON_SECRET);
  const schedulerRunning = database && process.env.DISABLE_CRON !== "1";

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
    paypal: {
      /* Beside Stripe, never instead of it: `configured` here only says
         whether the two env vars are set, not whether the button will
         actually render anywhere, which also depends on the region (never
         `lk`) and on Stripe being the region's chosen provider in the first
         place. See `paypalAvailableFor` in src/lib/paypal.ts. */
      configured: paypal,
      webhookConfigured: paypalWebhook,
      mode: paypal ? paypalMode() : null,
      missing: missing(
        "NEXT_PUBLIC_PAYPAL_CLIENT_ID",
        "PAYPAL_CLIENT_SECRET",
        "PAYPAL_WEBHOOK_ID",
      ),
      effect: !paypal
        ? "No PayPal button renders anywhere. Checkout looks and behaves exactly as it does with PayPal absent entirely."
        : !paypalWebhook
          ? "The PayPal button works: capture happens synchronously when a buyer approves. Its safety net does not: a payment that captures successfully but never finishes writing a booking on this server (a closed tab, a crashed process) has nothing to retry it. Set the webhook id."
          : "PayPal is a second way to pay beside Stripe for every region except Sri Lanka.",
    },
    payhere: {
      configured: payhere,
      mode: isSandbox() ? "sandbox" : "live",
      missing: missing("PAYHERE_MERCHANT_ID", "PAYHERE_MERCHANT_SECRET"),
      effect: payhere
        ? "Sri Lankan checkout opens the real PayHere checkout and charges in rupees."
        : stripe
          ? "Sri Lankan checkout falls back to Stripe, still charging in rupees."
          : "Sri Lankan checkout runs in the same labelled simulated mode as everywhere else.",
    },
    whereby: {
      configured: whereby,
      webhookConfigured: wherebyWebhook,
      missing: missing("WHEREBY_API_KEY", "WHEREBY_WEBHOOK_SECRET"),
      effect: !whereby
        ? "Lessons get a clearly labelled placeholder instead of a video room. Booking, emails and the lesson page all work; nothing can be joined and nothing is recorded."
        : !wherebyWebhook
          ? "Rooms are created and can be joined, but every event Whereby sends back is refused. Attendance is not recorded and no recording is ever attached to a lesson. Set the webhook secret."
          : "Lessons run in the room on the lesson page, attendance is recorded, and recordings are attached and swept after 30 days.",
    },
    scheduledJobs: {
      /* Two independent facts, not one. The in-process scheduler is what runs
         the jobs on a single-process deployment; CRON_SECRET is what lets a
         system crontab run them instead, which is the supported answer the
         moment the box runs more than one worker. Either alone is enough, and
         neither is a substitute for the other being reported honestly.
         `inProcessEnabled` is the configuration, not a liveness check: it says
         the scheduler was not switched off, not that a timer is ticking. */
      inProcessEnabled: schedulerRunning,
      routesEnabled: cronSecret,
      missing: missing("CRON_SECRET"),
      effect: schedulerRunning
        ? "Reminder emails go out every five minutes and recordings are swept nightly at 03:17 UTC, from inside this process."
        : !database
          ? "No database, so there is nothing to sweep and the scheduler is not started."
          : "DISABLE_CRON is set, so this process runs no jobs. Something else has to call the cron routes.",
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
