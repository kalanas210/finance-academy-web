"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { CircleAlert, CircleCheck, Loader2, Play, Trash2 } from "lucide-react";

import { Button, ButtonLink } from "@/components/ui/button";
import { Notice, Pill } from "@/components/ui/panel";
import { deleteRecordingAction, setRecordingHoldAction } from "@/lib/lesson-actions";
import type { ActionState } from "@/lib/lesson-actions";

/**
 * Everything an admin can do to one lesson recording, in one place.
 *
 * Three controls, and each of them says out loud what it does before it does
 * it. Playing is logged against the admin's own account, holding changes what
 * the retention sweep will do a month from now, and deleting cannot be undone.
 * None of those are obvious from a button label, so none of them is left to a
 * button label alone.
 *
 * A client component only because of the two-step delete confirm and the
 * pending states. The decisions are all made on the server: both actions
 * re-check `requireAdmin` and read the session back from the database, so
 * nothing here is load bearing beyond what a reader sees.
 */

export type RecordingControlsProps = {
  sessionId: string;
  recordingId: string | null;
  recordingStatus: string | null;
  /** ISO UTC, or null. */
  recordingAvailableAt: string | null;
  deleteAfter: string | null;
  hold: boolean;
  deleted: boolean;
  /** True when this lesson's room came from the keyless fallback. */
  simulated: boolean;
};

const EMPTY: ActionState = {};

export function RecordingControls({
  sessionId,
  recordingId,
  recordingStatus,
  recordingAvailableAt,
  deleteAfter,
  hold,
  deleted,
  simulated,
}: RecordingControlsProps) {
  const [holdState, holdAction, holdPending] = useActionState(setRecordingHoldAction, EMPTY);
  const [deleteState, deleteAction, deletePending] = useActionState(deleteRecordingAction, EMPTY);

  /* Local, and deliberately not a browser confirm(): a native dialog is easy
     to dismiss by muscle memory, and this one deletes a recording of a child
     with no way back. */
  const [armed, setArmed] = useState(false);

  /* Arming replaces the button that was pressed, and React does not move focus
     when a focused element unmounts. Without this, a keyboard admin who arms
     the delete is dropped to <body> and has to tab back to find the confirm
     they just asked for. */
  const confirmRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (armed) confirmRef.current?.focus();
  }, [armed]);

  const playable = Boolean(recordingId) && !deleted && !simulated;

  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-2.5">
        <StatePill
          deleted={deleted}
          simulated={simulated}
          recordingId={recordingId}
          recordingStatus={recordingStatus}
        />
        {hold ? <Pill tone="warn">On hold</Pill> : null}
      </div>

      {/* ── Watch ─────────────────────────────────────────────────────── */}

      {simulated ? (
        <p className="text-[0.9rem] leading-relaxed text-ink-500">
          No video provider is configured, so this lesson has a stand-in room and there is nothing
          to record. Recordings appear here once a Whereby key is in place.
        </p>
      ) : deleted ? (
        <p className="text-[0.9rem] leading-relaxed text-ink-500">
          This recording has been deleted. Deletion is permanent, so there is nothing left to play.
        </p>
      ) : playable ? (
        <div className="grid gap-2.5">
          {/*
            The href is a route handler that redirects off site to Whereby
            rather than a page, which is fine: next/link does not intercept a
            navigation with target="_blank", and ButtonLink forwards both
            attributes straight through. A new tab, so an admin who is halfway
            through reading the roster does not lose their place. The link
            itself is minted when it is clicked and is never stored anywhere.
          */}
          <ButtonLink
            href={`/api/admin/recordings/${sessionId}`}
            target="_blank"
            rel="noreferrer"
            variant="outline"
            size="sm"
          >
            <Play className="size-4" /> Play the recording
            <span className="sr-only"> (opens in a new tab)</span>
          </ButtonLink>
          <p className="text-[0.8rem] leading-relaxed text-ink-500">
            Every view is recorded against your account, with the time and where you opened it
            from. The list below shows who has already watched this one.
          </p>
          {recordingAvailableAt ? (
            <p className="text-[0.8rem] text-ink-400">
              Ready since {utcLabel(recordingAvailableAt)}.
            </p>
          ) : null}
        </div>
      ) : (
        <p className="text-[0.9rem] leading-relaxed text-ink-500">
          No recording has arrived for this lesson yet. One is uploaded a few minutes after the
          room closes, so a lesson that finished very recently may simply still be processing.
        </p>
      )}

      {/* ── Hold ──────────────────────────────────────────────────────── */}

      {deleted ? null : (
        <form action={holdAction} className="grid gap-3 border-t border-line pt-6">
          {holdState.error ? (
            <Notice tone="warn" icon={CircleAlert}>
              {holdState.error}
            </Notice>
          ) : null}
          {holdState.ok ? (
            <Notice tone="ok" icon={CircleCheck}>
              {holdState.ok}
            </Notice>
          ) : null}

          {/* Re-checked against the database on the server. This only says
              which lesson the admin was looking at. */}
          <input type="hidden" name="sessionId" value={sessionId} />
          <input type="hidden" name="hold" value={hold ? "off" : "on"} />

          <p className="text-[0.85rem] leading-relaxed text-ink-700">
            {hold
              ? "This recording is held, so the automatic retention sweep will leave it in place until the hold is released."
              : "A hold exempts this recording from the automatic retention sweep, so it stays while something is being looked into."}
          </p>

          <Button type="submit" variant="outline" size="sm" disabled={holdPending}>
            {holdPending ? (
              <>
                <Loader2 className="size-4 animate-spin" /> Saving
              </>
            ) : hold ? (
              "Release the hold"
            ) : (
              "Keep this recording"
            )}
          </Button>
        </form>
      )}

      {/* ── Delete now ────────────────────────────────────────────────── */}

      {recordingId && !deleted ? (
        <form action={deleteAction} className="grid gap-3 border-t border-line pt-6">
          {deleteState.error ? (
            <Notice tone="warn" icon={CircleAlert}>
              {deleteState.error}
            </Notice>
          ) : null}
          {deleteState.ok ? (
            <Notice tone="ok" icon={CircleCheck}>
              {deleteState.ok}
            </Notice>
          ) : null}

          <input type="hidden" name="sessionId" value={sessionId} />
          <input type="hidden" name="confirm" value="delete" />

          <p className="text-[0.85rem] leading-relaxed text-ink-700">
            Deleting removes the recording from Whereby straight away, ahead of the retention
            sweep. It cannot be undone.
            {/* Only worth quoting the date when the sweep is actually going to
                act on it. On a held recording the date is in the row but the
                sweep skips it, and printing it would promise a deletion that
                is not going to happen. */}
            {deleteAfter && !hold
              ? ` Left alone, the sweep deletes it on ${utcLabel(deleteAfter)}.`
              : ""}
          </p>

          {armed ? (
            <div className="flex flex-wrap items-center gap-3">
              <Button
                ref={confirmRef}
                type="submit"
                variant="outline"
                size="sm"
                disabled={deletePending}
              >
                {deletePending ? (
                  <>
                    <Loader2 className="size-4 animate-spin" /> Deleting
                  </>
                ) : (
                  <>
                    <Trash2 className="size-4" /> Yes, delete it permanently
                  </>
                )}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setArmed(false)}
                disabled={deletePending}
              >
                Keep it
              </Button>
            </div>
          ) : (
            <Button type="button" variant="outline" size="sm" onClick={() => setArmed(true)}>
              <Trash2 className="size-4" /> Delete this recording now
            </Button>
          )}
        </form>
      ) : null}
    </div>
  );
}

/* ── Small helpers, local to this component ─────────────────────────────── */

function StatePill({
  deleted,
  simulated,
  recordingId,
  recordingStatus,
}: Pick<RecordingControlsProps, "deleted" | "simulated" | "recordingId" | "recordingStatus">) {
  if (simulated) return <Pill tone="muted">Simulated room</Pill>;
  if (deleted) return <Pill tone="muted">Deleted</Pill>;
  if (!recordingId) return <Pill tone="warn">No recording</Pill>;

  if (recordingStatus === "failed") return <Pill tone="warn">Recording failed</Pill>;
  if (recordingStatus === "recording") return <Pill tone="neutral">Recording</Pill>;
  return <Pill tone="ok">Recording held on file</Pill>;
}

/**
 * An instant, read in UTC on purpose.
 *
 * This component is rendered on the server first and hydrated in a browser
 * that is very often in another zone. Formatting in whatever zone each side
 * happens to be in produces two different strings for the same instant, which
 * React reports as a hydration mismatch. UTC is the same everywhere, and the
 * label says so rather than leaving a reader to guess.
 */
function utcLabel(iso: string) {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "an unknown date";

  return `${new Intl.DateTimeFormat("en-NZ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  }).format(at)} UTC`;
}
