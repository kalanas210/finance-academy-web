"use client";

import { useEffect, useRef, useState } from "react";

import { CHAT_POLL_MS, type ChatEvent, type ChatEventType } from "@/lib/chat/events";

/**
 * The browser half of live chat.
 *
 * One `EventSource` on `/api/chat/stream`, and a timer that takes over when it
 * is not working. The hook never reads a message body and never receives one:
 * an event is a set of ids meaning "something changed", and the caller answers
 * it by re-fetching through the ordinary authorised path, where the participant
 * check, the block rule and the content filter all get their say again. That is
 * why `revision` is the whole public surface. A hook that carried message text
 * would be a second delivery path with none of those checks on it.
 *
 * ── Why the poll exists, and why it is not the mechanism ─────────────────────
 *
 * `EventSource` reconnects on its own after a dropped connection, on the delay
 * the route sends as its `retry:` line, so most blips heal without this hook
 * doing anything. What it cannot heal is a stream that never opened at all: a
 * corporate proxy that buffers `text/event-stream` into oblivion, or a browser
 * that has run out of connections to this origin. In those cases the reader
 * would sit in front of a chat that silently never updates, which is worse than
 * a chat that is ten seconds behind. So `error` starts a `CHAT_POLL_MS` timer
 * and `open` stops it again, and the two are never running together.
 *
 * The poll pauses while the tab is hidden and takes one reading when it comes
 * back. A backgrounded tab does not need a request every ten seconds, and the
 * reader sees a current thread the moment they look at it either way.
 */

export type ChatStreamState = {
  /** True only while a stream is actually open. False means the poll is doing it. */
  connected: boolean;
  /**
   * Increments on every event this hook decided the caller should act on.
   *
   * A counter rather than the event itself, because the caller's answer is
   * always the same: ask the server again. Making it a number means an effect
   * can depend on it without having to compare event objects.
   */
  revision: number;
  lastEventAt: string | null;
};

/**
 * Every named event the route can write. The bus has no others.
 *
 * `chatFrame` writes an `event:` line, so these are NAMED events and a default
 * `onmessage` handler would never fire for any of them. A type added to
 * `ChatEventType` without being added here compiles perfectly and is then
 * silently never heard, so the two lists have to be kept together.
 */
const EVENT_TYPES: ChatEventType[] = ["message", "read", "offer", "removed", "resync"];

export function useChatStream(options: {
  /** Only events for this conversation wake the caller. Omit to accept all. */
  conversationId?: string;
  onEvent?: (event: ChatEvent) => void;
}): ChatStreamState {
  const { conversationId } = options;

  const [state, setState] = useState<ChatStreamState>({
    connected: false,
    revision: 0,
    lastEventAt: null,
  });

  /* The callback lives in a ref rather than in the effect's dependency list.
     Callers pass an inline arrow, which is a new function on every render, and
     depending on it would tear down and rebuild the EventSource several times
     a second. The ref is written in its own effect rather than during render,
     because a ref written mid-render is a value the React Compiler is entitled
     to assume nobody changed. */
  const onEventRef = useRef(options.onEvent);
  useEffect(() => {
    onEventRef.current = options.onEvent;
  }, [options.onEvent]);

  useEffect(() => {
    /* Guarded rather than assumed: this file is imported by a server-rendered
       tree before it hydrates, and a very old browser has no EventSource at
       all. Either way the caller still works, on the poll alone. */
    if (typeof window === "undefined" || typeof EventSource === "undefined") return;

    let poll: ReturnType<typeof setInterval> | null = null;

    const nudge = (at: string | null) => {
      setState((prev) => ({
        connected: prev.connected,
        revision: prev.revision + 1,
        lastEventAt: at ?? prev.lastEventAt,
      }));
    };

    const startPolling = () => {
      if (poll) return;
      poll = setInterval(() => {
        /* A backgrounded tab is not being read, so it does not need a request
           every ten seconds. `visibilitychange` below takes the reading it
           missed the moment somebody looks at it again. */
        if (document.hidden) return;
        nudge(null);
      }, CHAT_POLL_MS);
    };

    const stopPolling = () => {
      if (!poll) return;
      clearInterval(poll);
      poll = null;
    };

    const source = new EventSource("/api/chat/stream");

    source.onopen = () => {
      stopPolling();
      setState((prev) => ({ ...prev, connected: true }));
    };

    /* Fires both when a live stream drops and when one could not be opened.
       EventSource itself decides which of those to retry: a network failure is
       retried on the route's `retry:` delay, an HTTP refusal is terminal and
       closes the source for good. Either way the poll covers the gap, and
       `onopen` will switch it back off if a stream returns. */
    source.onerror = () => {
      setState((prev) => ({ ...prev, connected: false }));
      startPolling();
    };

    const handle = (raw: Event) => {
      const event = parseFrame(raw);
      if (!event) return;

      /* A `resync` is the bus saying it lost and regained its Postgres
         connection, so an unknown number of events were missed. It carries no
         conversation id and must never be filtered out: it is the only thing
         standing between a three second blip and a message that silently never
         arrives. */
      if (event.type !== "resync" && conversationId && event.conversationId !== conversationId) {
        return;
      }

      nudge(event.at);
      onEventRef.current?.(event);
    };

    for (const type of EVENT_TYPES) source.addEventListener(type, handle);

    /* Coming back to a tab that has been hidden for an hour: take one reading
       straight away rather than waiting out a poll interval or a reconnect. */
    const onVisible = () => {
      if (!document.hidden) nudge(null);
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      for (const type of EVENT_TYPES) source.removeEventListener(type, handle);
      stopPolling();
      /* Closing is what releases the connection to this origin. A hook that
         leaked one per visited thread would run a browser out of sockets after
         half a dozen conversations. */
      source.close();
    };
  }, [conversationId]);

  return state;
}

/** One `data:` line back into an event, or null if it is not one. */
function parseFrame(raw: Event): ChatEvent | null {
  const data = (raw as MessageEvent<string>).data;
  if (typeof data !== "string") return null;

  try {
    const parsed = JSON.parse(data) as Partial<ChatEvent>;
    if (!parsed || typeof parsed.type !== "string") return null;

    return {
      type: parsed.type as ChatEventType,
      conversationId: typeof parsed.conversationId === "string" ? parsed.conversationId : "",
      messageId: typeof parsed.messageId === "string" ? parsed.messageId : undefined,
      offerId: typeof parsed.offerId === "string" ? parsed.offerId : undefined,
      at: typeof parsed.at === "string" ? parsed.at : new Date().toISOString(),
    };
  } catch {
    /* A frame we cannot read is a deploy in progress, not an emergency: the
       payload version moved under a tab that has been open across a release.
       Dropping it costs one refresh, and the poll is still running. */
    return null;
  }
}
