"use client";

import { useActionState, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { CircleAlert, Loader2, Send, ShieldAlert } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { sendMessageAction, type ChatActionState } from "@/lib/chat/actions";
import {
  BLOCKED_MESSAGE_NOTICE,
  MAX_MESSAGE_LENGTH,
  describeMatches,
  screenMessage,
} from "@/lib/content-filter";
import { cn } from "@/lib/utils";

/**
 * Writing a message.
 *
 * ── Why the box is controlled ────────────────────────────────────────────────
 *
 * React resets an uncontrolled form after a successful action, and a soft-block
 * IS a successful action: the row was written, it simply was not delivered. An
 * uncontrolled textarea would therefore blank itself at the exact moment the
 * reader is told their message did not go, which is the one moment losing their
 * words is unforgivable. So the value is held in state and cleared only when
 * the server confirms a delivered send, by handing back a new `sentAt`.
 *
 * ── Two filters, and which one counts ────────────────────────────────────────
 *
 * `screenMessage` runs here on every keystroke, and the answer it gives is a
 * courtesy: a quiet line under the box while somebody is still typing, so they
 * can fix it before pressing send rather than after. The server runs the same
 * function again on the body it actually receives, and that answer is the rule.
 * This copy can be skipped, patched or run in a browser with the script
 * disabled and nothing changes.
 *
 * ── The phone ────────────────────────────────────────────────────────────────
 *
 * Enter inserts a newline and the button sends. The other way round is faster
 * on a laptop and wrong on a phone, where Enter is the only way to start a new
 * line and there is no modifier key to fall back on. Ctrl or Cmd with Enter
 * sends, for the people who expect it, and the hint says so only where a
 * keyboard is likely to exist.
 */

export type ComposerProps = {
  conversationId: string;
  /** Called after a successful send so the parent can re-fetch. */
  onSent?: () => void;
  placeholder?: string;
};

const EMPTY: ChatActionState = {};

/** Past this, the counter appears. Below it, the limit is nobody's business. */
const COUNTER_FROM = MAX_MESSAGE_LENGTH - 400;

/** The tallest the box grows before it scrolls, in pixels. */
const MAX_BOX_HEIGHT = 220;

export function Composer({ conversationId, onSent, placeholder }: ComposerProps) {
  const [state, formAction, pending] = useActionState(sendMessageAction, EMPTY);
  const [value, setValue] = useState("");
  const box = useRef<HTMLTextAreaElement>(null);
  const fieldId = useId();

  /* `sentAt` is the server saying "this one went". Comparing against the last
     one we handled is what stops a re-render from clearing a box the reader has
     since started typing into again, and it is why the parent's callback can
     stay in the dependency list: a re-run on a new inline arrow finds the same
     `sentAt` it already handled and does nothing. */
  const handledSentAt = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!state.sentAt || state.sentAt === handledSentAt.current) return;
    handledSentAt.current = state.sentAt;
    setValue("");
    /* Focus stays in the box so a conversation can be had without reaching for
       the mouse between every message. */
    box.current?.focus();
    onSent?.();
  }, [state.sentAt, onSent]);

  /* Grows with the message and then scrolls, rather than growing without limit
     and pushing the send button off a phone screen. Layout effect so the height
     is right in the same frame the character lands, with no visible jump. */
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, MAX_BOX_HEIGHT)}px`;
  }, [value]);

  const trimmed = value.trim();
  const preview = trimmed ? screenMessage(value) : null;
  const held = state.held;

  return (
    <form action={formAction} className="grid gap-3">
      {/* Both of these appear only after a send, so both are announced rather
          than painted silently. The soft block is `alert` because it is the one
          place on this platform where a message is accepted and not delivered:
          a reader who is not told will reasonably believe it went. */}
      {state.error ? (
        <Notice tone="warn" icon={CircleAlert} role="alert">
          {state.error}
        </Notice>
      ) : null}

      {held ? (
        <Notice tone="warn" icon={ShieldAlert} title="This message was not sent" role="alert">
          <p>{BLOCKED_MESSAGE_NOTICE}</p>
          <p className="mt-2">
            {`We spotted what looks like ${describeMatches(state.heldMatches ?? [])}. Take it out and send it again, and it will go straight through.`}
          </p>
        </Notice>
      ) : null}

      <input type="hidden" name="conversationId" value={conversationId} />

      <label htmlFor={fieldId} className="sr-only">
        Write a message
      </label>
      <textarea
        ref={box}
        id={fieldId}
        name="body"
        rows={2}
        value={value}
        maxLength={MAX_MESSAGE_LENGTH}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            event.currentTarget.form?.requestSubmit();
          }
        }}
        placeholder={placeholder ?? "Write a message"}
        aria-describedby={`${fieldId}-hint`}
        /* 16px on phones on purpose: iOS Safari zooms the page in on any
           focused control smaller than that, which is the same reason the
           booking fields set it. */
        className="w-full resize-none rounded-xl border border-line bg-white px-4 py-3 text-base text-ink-900 transition placeholder:text-ink-300 focus:border-brand-400 focus:outline-none focus:ring-4 focus:ring-brand-100 sm:text-[0.9375rem]"
      />

      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <p id={`${fieldId}-hint`} className="text-[0.78rem] leading-relaxed text-ink-400">
          {preview?.blocked ? (
            <span className="font-semibold text-accent-600">
              {`This looks like it has ${describeMatches(preview.matches)} in it. Contact details and links to other apps stay on Lemon Learning, so it will not be delivered.`}
            </span>
          ) : (
            <>
              Everything about the lesson lives here.
              <span className="hidden sm:inline"> Ctrl or Cmd with Enter sends.</span>
            </>
          )}
        </p>

        <div className="flex items-center gap-3">
          {value.length >= COUNTER_FROM ? (
            <span
              className={cn(
                "text-[0.75rem] tabular-nums",
                value.length >= MAX_MESSAGE_LENGTH ? "font-semibold text-accent-600" : "text-ink-400",
              )}
            >
              {MAX_MESSAGE_LENGTH - value.length}
            </span>
          ) : null}

          <Button type="submit" size="sm" disabled={pending || trimmed.length === 0}>
            {pending ? (
              <>
                <Loader2 className="size-4 animate-spin" /> Sending
              </>
            ) : (
              <>
                Send <Send className="size-4" />
              </>
            )}
          </Button>
        </div>
      </div>
    </form>
  );
}
