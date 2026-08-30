"use client";

import { useActionState, useState } from "react";
import { CalendarDays, CircleAlert, CircleCheck, Clock3, Loader2 } from "lucide-react";

import {
  bookingDateLabel,
  bookingTimeLabel,
  timezoneNote,
} from "@/components/bookings/booking-list";
import { OfferStatusPill } from "@/components/chat/offer-status-pill";
import { Arrow, Button, ButtonLink } from "@/components/ui/button";
import { Notice, Panel } from "@/components/ui/panel";
import type { ChatViewerRole } from "@/lib/chat/access";
import { declineOfferAction, withdrawOfferAction } from "@/lib/chat/offer-actions";
import type { ThreadOffer } from "@/lib/chat/queries";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * A custom plan, as it sits in the thread.
 *
 * One component for all five states, because the difference between a live plan
 * and an expired one should be a pill and a missing button, not a different
 * card. A declined, expired or withdrawn plan still shows every session, the
 * duration and the price: what was offered is part of the conversation, and
 * hiding it would leave a student scrolling past "we agreed something" with
 * nothing to point at.
 *
 * ── Two things this card deliberately does not do ────────────────────────────
 *
 * It does not decide who may act. `canRespond` and `canWithdraw` control what
 * is rendered, and the server re-reads the offer, its conversation and the
 * teacher's profile before it changes anything. A button that should not be
 * here is a cosmetic bug, never a permission one.
 *
 * It does not open a dialog. There is no modal anywhere in this codebase and S4
 * refused to invent one, so declining and taking back are both a second state
 * of this same card, in place, with a way out.
 */

const EMPTY: ActionState = {};

export type OfferCardProps = {
  offer: ThreadOffer;
  /** Which side is reading it. */
  role: ChatViewerRole;
  /** The zone the proposed times are rendered in. */
  timezone: string;
  serverNow: string;
  /** True only for the student on a `sent`, unexpired offer. */
  canRespond: boolean;
  /** True only for the teacher on a `sent` offer. */
  canWithdraw: boolean;
};

export function OfferCard({
  offer,
  role,
  timezone,
  serverNow,
  canRespond,
  canWithdraw,
}: OfferCardProps) {
  const [confirming, setConfirming] = useState(false);

  const live = offer.status === "sent";
  const heading = offer.gigTitle ? `Custom plan: ${offer.gigTitle}` : "Custom plan";

  return (
    <Panel title={heading} action={<OfferStatusPill status={offer.status} />}>
      <p className="text-[0.9375rem] leading-relaxed text-ink-700">
        {offer.sessionsCount === 1
          ? `One session of ${offer.durationMinutes} minutes.`
          : `${offer.sessionsCount} sessions of ${offer.durationMinutes} minutes each.`}
      </p>

      <ul className="mt-5 grid gap-2.5">
        {offer.proposedTimes.map((iso, index) => (
          <li
            key={iso}
            className="rounded-xl border border-line bg-canvas p-4 sm:p-5"
          >
            <p className="flex items-center gap-2 text-[0.8rem] font-semibold text-ink-700">
              <CalendarDays className="size-3.5 text-brand-600" />
              Session {index + 1}
            </p>
            <p className="mt-1.5 text-[0.9375rem] text-ink-900">
              {/*
                The start only, and the duration said once above.
                Rendering an end time would mean adding minutes to a Date, which
                crosses a daylight saving change wrong. The slot engine is the
                only thing in this codebase allowed to compute an end instant,
                and it is not on this side of the wire.
              */}
              {sessionLabel(iso, timezone)}
            </p>
          </li>
        ))}
      </ul>

      <p className="mt-3 text-[0.8rem] text-ink-400">{timezoneNote(timezone)}</p>

      {offer.expiresAt && live ? (
        <p className="mt-4 flex items-center gap-2 text-[0.85rem] text-ink-500">
          <Clock3 className="size-3.5 text-ink-400" />
          {expiryLine(offer.expiresAt, serverNow, timezone)}
        </p>
      ) : null}

      <div className="mt-6 flex flex-wrap items-end justify-between gap-x-4 gap-y-3 border-t border-line pt-6">
        <div>
          <p className="whitespace-nowrap text-[clamp(1.25rem,1.4vw,1.5rem)] leading-none text-ink-900">
            {offer.totalLabel}
          </p>
          <p className="mt-1.5 text-[0.8rem] text-ink-400">
            {offer.sessionsCount === 1
              ? "for the session"
              : `for all ${offer.sessionsCount} sessions, about ${offer.perSessionLabel} each`}
          </p>
        </div>

        {canRespond && !confirming ? (
          <div className="flex flex-wrap items-center gap-3">
            <ButtonLink href={`/checkout/offer/${offer.id}`} size="sm">
              Accept and pay <Arrow />
            </ButtonLink>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setConfirming(true)}
            >
              No thanks
            </Button>
          </div>
        ) : null}

        {canWithdraw && !confirming ? (
          <Button type="button" variant="outline" size="sm" onClick={() => setConfirming(true)}>
            Take this plan back
          </Button>
        ) : null}
      </div>

      {confirming ? (
        <div className="mt-6">
          {canRespond ? (
            <ConfirmPanel
              action={declineOfferAction}
              offerId={offer.id}
              title="Let your teacher know this is not for you?"
              copy="They can send a different plan afterwards, and nothing has been charged."
              confirm="Decline this plan"
              onCancel={() => setConfirming(false)}
            />
          ) : (
            <ConfirmPanel
              action={withdrawOfferAction}
              offerId={offer.id}
              title="Take this plan back?"
              copy="Your student will no longer be able to accept it. You can send a new one straight after."
              confirm="Take it back"
              onCancel={() => setConfirming(false)}
            />
          )}
        </div>
      ) : null}

      {!live && role === "student" && offer.status === "expired" ? (
        <p className="mt-5 text-[0.85rem] leading-relaxed text-ink-500">
          This plan is no longer available. Ask your teacher to send it again and it will be here
          waiting.
        </p>
      ) : null}
    </Panel>
  );
}

/**
 * The confirm step, as a second state of the card rather than a dialog.
 *
 * Mirrors `src/components/bookings/cancel-panel.tsx`, which explains at its top
 * why there is no modal anywhere in this codebase and why S4 did not invent
 * one. The cancel button gets the reader back with nothing changed.
 */
function ConfirmPanel({
  action,
  offerId,
  title,
  copy,
  confirm,
  onCancel,
}: {
  action: (prev: ActionState, form: FormData) => Promise<ActionState>;
  offerId: string;
  title: string;
  copy: string;
  confirm: string;
  onCancel: () => void;
}) {
  const [state, formAction, pending] = useActionState(action, EMPTY);

  if (state.ok) {
    return (
      /* Announced: this replaces the panel the reader just submitted from, so
         nothing else on screen says the decline or the withdrawal went through. */
      <Notice tone="ok" icon={CircleCheck} role="status">
        {state.ok}
      </Notice>
    );
  }

  return (
    <div className="rounded-xl border border-accent-200 bg-accent-50 p-4 sm:p-5">
      <p className="text-[0.9rem] font-semibold text-ink-900">{title}</p>
      <p className="mt-1.5 text-[0.85rem] leading-relaxed text-ink-700">{copy}</p>

      {state.error ? (
        <div className="mt-4">
          <Notice tone="warn" icon={CircleAlert} role="alert">
            {state.error}
          </Notice>
        </div>
      ) : null}

      <form action={formAction} className="mt-4 flex flex-wrap items-center gap-3">
        {/* The only thing the browser names. Everything else about this offer,
            including which conversation it belongs to and who may answer it, is
            re-read from the database by the action. */}
        <input type="hidden" name="offerId" value={offerId} />
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Saving
            </>
          ) : (
            confirm
          )}
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={onCancel} disabled={pending}>
          Leave it as it is
        </Button>
      </form>
    </div>
  );
}

/** "Tuesday 3 September 2026, 5:30 PM", in the thread's own zone. */
function sessionLabel(iso: string, timezone: string): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return iso;
  return `${bookingDateLabel(at, timezone)}, ${bookingTimeLabel(at, timezone)}`;
}

/**
 * How long is left, measured against the SERVER's clock.
 *
 * `serverNow` travels with the thread so a device whose clock is a day out
 * cannot decide that a live plan has expired, or that an expired one is still
 * open. The same reason `LessonCountdown` is handed one.
 */
function expiryLine(expiresAt: string, serverNow: string, timezone: string): string {
  const at = Date.parse(expiresAt);
  const now = Date.parse(serverNow);

  if (Number.isNaN(at) || Number.isNaN(now)) return "This plan has an expiry date.";
  if (at <= now) return "This plan has run out of time.";

  const hours = Math.round((at - now) / 3_600_000);
  if (hours < 1) return "This plan runs out within the hour.";
  if (hours < 24) return `This plan runs out in about ${hours} ${hours === 1 ? "hour" : "hours"}.`;

  const days = Math.round(hours / 24);
  return `Open until ${bookingDateLabel(new Date(at), timezone)}, about ${days} ${days === 1 ? "day" : "days"} away.`;
}
