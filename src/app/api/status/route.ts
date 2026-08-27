import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { dbConfigured, getDb } from "@/lib/db";
import { isSandbox, payhereConfigured } from "@/lib/payhere";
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
  const payhere = payhereConfigured();

  const reachable = database ? await databaseReachable() : false;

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
  });
}
