"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, CircleAlert, Clock3 } from "lucide-react";

import { timezoneNote } from "@/components/bookings/booking-list";
import { MessageBubble } from "@/components/chat/message-bubble";
import { Composer } from "@/components/chat/composer";
import { OfferCard } from "@/components/chat/offer-card";
import { OfferComposer } from "@/components/chat/offer-composer";
import { ReportControl } from "@/components/chat/report-control";
import { useChatStream } from "@/components/chat/use-chat-stream";
import { Empty, Notice, Panel } from "@/components/ui/panel";
import type { ChatViewerRole } from "@/lib/chat/access";
import type { ThreadMessage, ThreadOffer, ThreadView } from "@/lib/chat/queries";
import type { Currency } from "@/lib/regions";

/**
 * One conversation, live.
 *
 * ── How a message gets on screen without a reload ────────────────────────────
 *
 * `useChatStream` says only "something changed in this conversation". This
 * component answers by re-fetching `/api/chat/conversations/<id>`, which is the
 * same authorised read the page did on the server, so the participant check,
 * the blocked-message filter and the unread rule all run again on the way back.
 * Nothing is appended from the event itself. That is deliberate and it is the
 * whole safety argument: if a message could be rendered from a wire frame, the
 * frame would be a second delivery path with none of those rules attached to
 * it, and the first thing to slip through it would be a soft-blocked phone
 * number arriving at the child it was aimed at.
 *
 * ── Two sources of truth, reconciled ─────────────────────────────────────────
 *
 * The server render is the first source and the re-fetch is the second. They
 * are kept in step by `serverNow`: a fresh server render always carries a new
 * one, so a changed `serverNow` means "the page underneath me re-rendered,
 * adopt it". A re-fetch replaces the messages without touching that seed, so
 * the two never fight. This is the sanctioned adjust-during-render pattern, the
 * same one the site header uses to close its drawer on navigation.
 *
 * ── Reading marks the thread read, and that is a write ────────────────────────
 *
 * Opening a thread posts to the read endpoint, once per newly arrived incoming
 * message rather than once per render, and then calls `router.refresh()` so the
 * unread badges in the nav above catch up in the same beat. An admin never
 * posts it: reading is not participating, and moving a marker a safeguarding
 * review might later ask about is not something an observer should be able to
 * do by opening a page.
 */

export type ThreadProps = {
  conversationId: string;
  role: ChatViewerRole;
  otherName: string;
  timezone: string;
  messages: ThreadMessage[];
  offers: ThreadOffer[];
  /** ISO UTC from the server. Every relative label is computed against this. */
  serverNow: string;
  /** False for an admin, and for anyone the consent gate has closed. */
  canPost: boolean;
  /** Rendered above the composer when canPost is false. */
  postRefusal?: { title: string; body: string } | null;
  /** True for the teacher on a custom-request thread. Shows the offer composer. */
  canOffer: boolean;
  gigOptions: { id: string; title: string; durationMinutes: number }[];
  /**
   * What the offer composer needs and a thread does not otherwise know.
   *
   * NOT in the S6 contract's ThreadProps, and added here as an OPTIONAL field
   * rather than a required one so every call site the contract describes still
   * type-checks. The contract gives the thread `canOffer` and `gigOptions` but
   * no currency, and an offer must be priced in the currency frozen onto the
   * student's own request rather than in whatever the teacher happens to be
   * browsing in. The page has that (on `customRequest.budgetCurrency`) and the
   * thread does not, so the page hands it down. When it is absent the composer
   * is simply not offered, which is the right failure: a teacher cannot quote a
   * price in a currency nobody has established.
   */
  offerContext?: {
    currency: Currency;
    teacherTimezone: string;
    studentTimezone: string;
    prefill?: { sessionsCount?: number; durationMinutes?: number; subject?: string };
  } | null;
};

/** One entry on the timeline: a message or an offer, sorted together. */
type Entry =
  | { kind: "message"; at: number; message: ThreadMessage }
  | { kind: "offer"; at: number; offer: ThreadOffer };

/** How close to the bottom still counts as "reading the latest", in pixels. */
const STICK_THRESHOLD = 120;

/** How long before a stream that has not opened is worth mentioning. */
const CONNECTION_GRACE_MS = 6_000;

export function Thread({
  conversationId,
  role,
  otherName,
  timezone,
  messages,
  offers,
  serverNow,
  canPost,
  postRefusal,
  canOffer,
  gigOptions,
  offerContext,
}: ThreadProps) {
  const router = useRouter();

  const [view, setView] = useState({ messages, offers, serverNow });
  const [seed, setSeed] = useState(serverNow);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [newBelow, setNewBelow] = useState(false);
  const [settled, setSettled] = useState(false);

  /* The page underneath re-rendered on the server, so adopt what it fetched.
     Adjusting state during render is the sanctioned way to reset on a changed
     prop, and it costs no extra render pass. */
  if (seed !== serverNow) {
    setSeed(serverNow);
    setView({ messages, offers, serverNow });
    setLoadError(null);
  }

  const log = useRef<HTMLDivElement>(null);
  const stuckToBottom = useRef(true);
  const messageCount = view.messages.length + view.offers.length;
  const lastCount = useRef(messageCount);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(`/api/chat/conversations/${conversationId}`, {
        cache: "no-store",
      });
      if (!response.ok) {
        setLoadError(
          "We could not load the newest messages just now. Reload the page and they should come back.",
        );
        return;
      }
      const next = (await response.json()) as ThreadView;
      setLoadError(null);
      setView({ messages: next.messages, offers: next.offers, serverNow: next.serverNow });
    } catch {
      /* Offline, or the tab is being closed. The poll inside the hook is still
         running, so the next attempt heals it without anything else happening. */
      setLoadError(
        "We could not load the newest messages just now. Reload the page and they should come back.",
      );
    }
  }, [conversationId]);

  const stream = useChatStream({ conversationId });

  /* Revision 0 is the starting value, not an event: the server render already
     carried the current messages, so re-fetching them on mount would be a wasted
     request on every thread anybody opens. */
  const handledRevision = useRef(0);
  useEffect(() => {
    if (stream.revision === handledRevision.current) return;
    handledRevision.current = stream.revision;
    void refresh();
  }, [stream.revision, refresh]);

  /* A stream takes a moment to open, and saying "not connected" during that
     moment would make a working page look broken every time it loads. */
  useEffect(() => {
    const timer = setTimeout(() => setSettled(true), CONNECTION_GRACE_MS);
    return () => clearTimeout(timer);
  }, []);

  /* Keyed on the newest delivered message from the other side rather than on
     every render, so this posts once per arrival. `router.refresh()` gives a new
     `serverNow`, which re-seeds the view above, which leaves this key unchanged.
     That is what stops the refresh from feeding itself. */
  const lastIncomingId = newestIncomingId(view.messages);
  useEffect(() => {
    if (role === "admin" || !lastIncomingId) return;

    let cancelled = false;
    void fetch(`/api/chat/conversations/${conversationId}/read`, { method: "POST" })
      .then(() => {
        if (!cancelled) router.refresh();
      })
      .catch(() => {
        /* A read marker that did not move leaves a badge showing for longer
           than it should. Nothing is lost and the next open tries again. */
      });

    return () => {
      cancelled = true;
    };
  }, [conversationId, lastIncomingId, role, router]);

  /* Follow the conversation down, but only for somebody who was already at the
     bottom of it. Yanking a reader who has scrolled up to re-read something is
     how a chat becomes unusable on a long thread. */
  useLayoutEffect(() => {
    const el = log.current;
    if (!el) return;

    const grew = messageCount > lastCount.current;
    lastCount.current = messageCount;

    if (stuckToBottom.current) {
      el.scrollTop = el.scrollHeight;
      setNewBelow(false);
    } else if (grew) {
      setNewBelow(true);
    }
  }, [messageCount]);

  const entries = timeline(view.messages, view.offers);
  const now = Date.parse(view.serverNow);

  return (
    <div className="grid gap-6">
      <Panel title={otherName}>
        {loadError ? (
          <div className="mb-5">
            <Notice tone="warn" icon={CircleAlert}>
              {loadError}
            </Notice>
          </div>
        ) : null}

        <div className="relative">
          <div
            ref={log}
            tabIndex={0}
            role="log"
            aria-live="polite"
            aria-relevant="additions"
            aria-label={`Messages with ${otherName}`}
            onScroll={(event) => {
              const el = event.currentTarget;
              const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
              stuckToBottom.current = distance <= STICK_THRESHOLD;
              if (stuckToBottom.current) setNewBelow(false);
            }}
            /* A bounded, scrollable log rather than a page that grows without
               end: it keeps the composer on screen on a phone, which is the
               whole point of a chat. `overscroll-contain` stops a flick at the
               top of the log from scrolling the page behind it, and `tabIndex`
               is what makes the region reachable by keyboard at all. */
            className="max-h-[min(60vh,34rem)] overflow-y-auto overscroll-contain rounded-xl focus:outline-none focus-visible:ring-4 focus-visible:ring-brand-100"
          >
            {entries.length === 0 ? (
              <Empty>
                {role === "teacher"
                  ? "Nothing here yet. Say hello and ask what they would like help with."
                  : "Nothing here yet. Say hello, and tell your teacher what you would like to work on."}
              </Empty>
            ) : (
              <ul className="grid gap-4 pr-1">
                {entries.map((entry) =>
                  entry.kind === "message" ? (
                    <MessageBubble
                      key={`m-${entry.message.id}`}
                      message={entry.message}
                      timezone={timezone}
                      serverNow={view.serverNow}
                      role={role}
                      action={
                        /* Reportable only when it came from somebody else.
                           Reporting your own message is not a thing, and the
                           control would only be in the way. */
                        entry.message.mine || entry.message.senderRole === "system" ? null : (
                          <ReportControl targetType="message" messageId={entry.message.id} />
                        )
                      }
                    />
                  ) : (
                    <li key={`o-${entry.offer.id}`}>
                      <OfferCard
                        offer={entry.offer}
                        role={role}
                        timezone={timezone}
                        serverNow={view.serverNow}
                        canRespond={canRespondTo(entry.offer, role, now)}
                        canWithdraw={role === "teacher" && entry.offer.status === "sent"}
                      />
                    </li>
                  ),
                )}
              </ul>
            )}
          </div>

          {newBelow ? (
            <button
              type="button"
              onClick={() => {
                const el = log.current;
                if (!el) return;
                el.scrollTop = el.scrollHeight;
                stuckToBottom.current = true;
                setNewBelow(false);
              }}
              className="absolute inset-x-0 bottom-3 mx-auto flex w-fit items-center gap-2 rounded-[6px] border border-accent-200 bg-accent-50 px-3.5 py-2 text-[0.8rem] font-semibold text-accent-600 shadow-[var(--shadow-card)]"
            >
              <ArrowDown className="size-4" /> New messages
            </button>
          ) : null}
        </div>

        <p className="mt-4 text-[0.78rem] text-ink-400">
          {timezoneNote(timezone)}
          {settled && !stream.connected
            ? " Live updates are not getting through, so this page is checking every few seconds instead."
            : ""}
        </p>

        <div className="mt-5 border-t border-line pt-5">
          {canPost ? (
            <Composer
              conversationId={conversationId}
              onSent={() => {
                /* Own message straight onto the screen. The server sent no
                   event for it, because a NOTIFY about your own message would
                   be a round trip to be told what you already know. */
                stuckToBottom.current = true;
                void refresh();
                router.refresh();
              }}
              placeholder={
                role === "teacher" ? "Write to your student" : "Write to your teacher"
              }
            />
          ) : postRefusal ? (
            <Notice tone="warn" icon={Clock3} title={postRefusal.title}>
              {postRefusal.body}
            </Notice>
          ) : (
            <p className="text-[0.85rem] leading-relaxed text-ink-500">
              {role === "admin"
                ? "You are reading this conversation as an admin. Admins can read every thread and write in none of them."
                : "You cannot post in this conversation."}
            </p>
          )}
        </div>
      </Panel>

      {/* Offered only when the page could establish a currency for it. See the
          note on `offerContext` above.

          Rendered bare rather than inside a Panel: `OfferComposer` supplies its
          own, for the form and for the "publish a lesson first" state alike.
          Wrapping it produced a bordered card with a shadow inside an identical
          one, four rem of padding a side, under two stacked headings reading
          "Send a plan" and then "Send a custom plan". */}
      {canOffer && offerContext ? (
        <OfferComposer
          conversationId={conversationId}
          teacherTimezone={offerContext.teacherTimezone}
          studentTimezone={offerContext.studentTimezone}
          currency={offerContext.currency}
          gigs={gigOptions}
          prefill={offerContext.prefill}
        />
      ) : null}
    </div>
  );
}

/* ── Small pieces, local to this component ──────────────────────────────── */

/** Messages and offers as one list, oldest first. */
function timeline(messages: ThreadMessage[], offers: ThreadOffer[]): Entry[] {
  const entries: Entry[] = [
    ...messages.map<Entry>((message) => ({
      kind: "message",
      at: Date.parse(message.createdAt),
      message,
    })),
    ...offers.map<Entry>((offer) => ({ kind: "offer", at: Date.parse(offer.createdAt), offer })),
  ];

  /* A row whose timestamp will not parse sorts to the top rather than throwing
     the whole order out with a NaN comparison. */
  return entries.sort((a, b) => (Number.isFinite(a.at) ? a.at : 0) - (Number.isFinite(b.at) ? b.at : 0));
}

/** The newest delivered message from the other side, or null. */
function newestIncomingId(messages: ThreadMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message.mine && !message.blocked && message.senderRole !== "system") return message.id;
  }
  return null;
}

/** A student may accept or decline only a live offer that has not run out. */
function canRespondTo(offer: ThreadOffer, role: ChatViewerRole, now: number): boolean {
  if (role !== "student" || offer.status !== "sent") return false;
  if (!offer.expiresAt) return true;

  const expires = Date.parse(offer.expiresAt);
  return !Number.isFinite(expires) || expires > now;
}
