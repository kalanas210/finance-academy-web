import type { Metadata } from "next";

import { ButtonLink } from "@/components/ui/button";
import { Empty, Notice, Panel, Row, Rows } from "@/components/ui/panel";
import { requireAdmin } from "@/lib/admin-session";
import { googleCalendarStatus } from "@/lib/calendar/google";

/**
 * The one Google Calendar connection this platform uses (BUILD-PLAYBOOK-V2.md
 * section 6.1). Nothing here writes anything itself - it only reads
 * `googleCalendarStatus()` and links to the OAuth routes that do.
 */

export const metadata: Metadata = { title: "Google Calendar" };

const ERROR_MESSAGES: Record<string, string> = {
  not_configured:
    "Google Calendar is not set up on this deployment yet - see the note below.",
  google_denied: "The connection was cancelled before it finished.",
  invalid_state: "That connection attempt could not be verified. Please try again.",
  exchange_failed: "Google could not confirm the connection. Please try again.",
  store_failed: "The connection could not be saved. Please try again.",
};

export default async function AdminGoogleSettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ connected?: string; error?: string }>;
}) {
  /* admin-session's `requireAdmin`, not the deleted public one: an administrator
     is a row in admin_users now, never a flag on a public account. Repeated from
     the layout because a page rendered on its own must still refuse. */
  await requireAdmin("/admin");

  const { connected, error } = await searchParams;
  const status = await googleCalendarStatus();

  return (
    <>
      {/* The page's own <h1>: the S13 shell's topbar replaced the hero band
          that used to carry the section's only one, above every page. */}
      <h1 className="text-[clamp(1.5rem,3vw,2rem)]">Google Calendar</h1>
      <p className="mt-2 max-w-2xl text-[0.9rem] leading-relaxed text-ink-500">
        Connect one Google account here and every lesson an admin schedules gets a real
        Calendar event with a Google Meet link, sent straight to the student&apos;s and
        teacher&apos;s own calendars.
      </p>

      <div className="mt-7 max-w-xl space-y-5">
        {connected === "1" ? (
          <Notice tone="ok" role="status" title="Connected">
            Google Calendar is now connected. New lessons scheduled from here on will get a
            Meet link.
          </Notice>
        ) : null}

        {error ? (
          <Notice tone="warn" role="alert" title="Could not connect">
            {ERROR_MESSAGES[error] ?? "Something went wrong connecting Google Calendar. Please try again."}
          </Notice>
        ) : null}

        <Panel
          title="Connection"
          action={
            status.configured ? (
              <ButtonLink href="/api/admin/google/connect" variant="outline" size="sm">
                {status.connected ? "Reconnect" : "Connect Google Calendar"}
              </ButtonLink>
            ) : undefined
          }
        >
          {!status.configured ? (
            <Empty>
              Set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GOOGLE_TOKEN_ENCRYPTION_KEY in
              this deployment&apos;s environment to turn this on. See .env.example for where
              each one comes from.
            </Empty>
          ) : status.connected ? (
            <Rows>
              <Row label="Status" value="Connected" />
              <Row label="Google account" value={status.accountEmail ?? "Unknown"} />
              <Row
                label="Connected"
                value={status.connectedAt ? status.connectedAt.toLocaleString("en-NZ") : "Unknown"}
              />
            </Rows>
          ) : (
            <Empty>
              Not connected yet. Scheduling a lesson still works without this - it just will
              not get a Meet link until an admin connects a Google account here.
            </Empty>
          )}
        </Panel>
      </div>
    </>
  );
}
