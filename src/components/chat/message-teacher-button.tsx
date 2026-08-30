"use client";

import { useActionState } from "react";
import { CircleAlert, Loader2, MessageSquare } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { openConversationAction } from "@/lib/chat/actions";
import type { ActionState } from "@/lib/teacher-actions";

/**
 * The way from a booking into the thread about it.
 *
 * NOT in the S6 file list, and it exists because `openConversationAction` is a
 * `useActionState` action, taking a previous state and returning one. A plain
 * `<form action={...}>` on a server-rendered page cannot call that shape, and
 * more importantly it would have nowhere to put the refusal: a student whose
 * parent has not yet approved their account must be told that in words rather
 * than clicking a button that silently does nothing.
 *
 * The form carries a teacher profile id, which is a note about the page the
 * reader was on and never a claim. `ensureConversation` on the server derives
 * the booking that links these two people itself, and refuses when there is
 * none. That is the whole no-cold-messages rule, and it is not something a
 * hidden field can talk its way past.
 */

const EMPTY: ActionState = {};

export function MessageTeacherButton({
  teacherProfileId,
  label = "Message your teacher",
}: {
  teacherProfileId: string;
  label?: string;
}) {
  const [state, formAction, pending] = useActionState(openConversationAction, EMPTY);

  return (
    <form action={formAction} className="grid gap-4">
      {state.error ? (
        <Notice tone="warn" icon={CircleAlert} role="alert">
          {state.error}
        </Notice>
      ) : null}

      <input type="hidden" name="teacherProfileId" value={teacherProfileId} />

      <Button type="submit" variant="outline" size="sm" className="w-full" disabled={pending}>
        {pending ? (
          <>
            <Loader2 className="size-4 animate-spin" /> Opening
          </>
        ) : (
          <>
            <MessageSquare className="size-4" /> {label}
          </>
        )}
      </Button>
    </form>
  );
}
