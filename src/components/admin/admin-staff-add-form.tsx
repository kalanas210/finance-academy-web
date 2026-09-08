"use client";

import { useActionState, useState } from "react";
import { CircleAlert, Copy, KeyRound, Loader2 } from "lucide-react";

import { Field, TextInput } from "@/components/booking/fields";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import { addAdminAction, type StaffActionState } from "@/lib/admin-staff-actions";

/**
 * Adding a colleague: a name, an address, and a password nobody chose.
 *
 * The password is generated on the server and shown here exactly once, which is
 * the same bargain scripts/admin-account.ts makes when it prints one to a
 * terminal. Two alternatives were rejected. A password field on this form gets
 * a memorable password, typed on a screen somebody else can see, onto an
 * account that opens every teacher's identity document. An emailed invite link
 * needs a delivery path this build does not have for administrators, and would
 * put an account-creating token in an inbox.
 *
 * So the panel that follows a successful add is the only copy that will ever
 * exist. If it is closed before the password is saved, the fix is
 * `npm run admin -- password --email ...` from the server, not a reset button
 * here - see the note on `changeOwnPasswordAction` for why that button is
 * deliberately missing.
 */

const EMPTY: StaffActionState = {};

export function AdminStaffAddForm() {
  const [state, formAction, pending] = useActionState(addAdminAction, EMPTY);
  const errors = state.fieldErrors ?? {};

  /**
   * The address of the most recent successful add, and the generation marker
   * everything below keys off. It changes exactly once per creation and never
   * repeats, because adding the same address twice is refused.
   */
  const createdKey = state.created?.email ?? null;

  /* The two fields are held in state because this form can be refused - a
     duplicate address is the everyday case - and React commits a real
     `form.reset()` when a `<form action>` settles, refusal included. An
     uncontrolled field would throw away the name the admin just typed
     alongside the address they have to correct.
     src/components/booking/fields.tsx writes that rule down.

     Emptying them after a SUCCESS is then this component's problem, and it is
     done by comparing the remembered draft's marker against the current one
     rather than by a `useEffect` that calls setState: an effect for this
     cascades a second render every time the action settles, and the React
     compiler's lint rule refuses it outright. */
  const [draft, setDraft] = useState<{ key: string | null; name: string; email: string }>({
    key: null,
    name: "",
    email: "",
  });
  const fields =
    createdKey !== null && draft.key !== createdKey
      ? { key: createdKey, name: "", email: "" }
      : draft;

  /**
   * The password panel, and the one piece of state here that is genuinely
   * load bearing.
   *
   * `state.created` only exists in the result of the action that created it, so
   * reading it directly would take the panel off the screen the moment the NEXT
   * submission settles - including a submission that was refused, and including
   * the empty one an admin sends by clicking the button again out of habit. The
   * password would be gone with it, and gone here means gone: the only way back
   * is `npm run admin -- password` on the server. So the panel on screen is
   * carried across each submission by the submit handler below, and leaves only
   * when the admin says they have saved it.
   *
   * Dismissal and the copy button remember the address they belong to rather
   * than a boolean, so a second creation gets its own fresh panel instead of
   * inheriting the last one's state.
   */
  const [held, setHeld] = useState<NonNullable<StaffActionState["created"]> | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const latest = state.created ?? held;
  const created = latest && latest.email !== dismissed ? latest : null;

  async function copyPassword(value: string, key: string) {
    /* Clipboard access is refused outside a secure context, so the password
       stays on screen either way and this button is a convenience, never the
       only way to get it. */
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
    } catch {
      setCopied(null);
    }
  }

  return (
    <div className="grid gap-5">
      {created ? (
        <Notice tone="warn" icon={KeyRound} title="Save this password now" role="status">
          <p>
            {created.name} ({created.email}) can sign in at /admin/login with the password below.
            This is the only time it is shown.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <code className="select-all rounded-lg border border-line-strong bg-white px-3 py-2 font-mono text-[0.9375rem] text-ink-900">
              {created.password}
            </code>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => copyPassword(created.password, created.email)}
            >
              <Copy className="size-4" />
              {copied === created.email ? "Copied" : "Copy"}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setDismissed(created.email)}
            >
              I have saved it
            </Button>
          </div>
        </Notice>
      ) : null}

      {/* Both halves of what has to survive this submission, committed in an
          event handler rather than an effect so nothing re-renders twice.
          Committing the derived fields keeps the clear-on-success above from
          resurrecting the PREVIOUS person's details on the next refusal, and
          holding the password panel keeps it on screen through a submission
          that comes back refused. */}
      <form
        action={formAction}
        onSubmit={() => {
          setDraft(fields);
          setHeld(created);
        }}
        className="grid gap-4"
      >
        {state.error ? (
          <Notice tone="warn" icon={CircleAlert} role="alert">
            {state.error}
          </Notice>
        ) : null}

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" htmlFor="staff-name" error={errors.name} required>
            <TextInput
              id="staff-name"
              name="name"
              value={fields.name}
              onChange={(event) => setDraft({ ...fields, name: event.target.value })}
              error={errors.name}
              maxLength={140}
              autoComplete="off"
            />
          </Field>

          <Field
            label="Email address"
            htmlFor="staff-email"
            error={errors.email}
            hint="They sign in with this, not with a public account."
            required
          >
            <TextInput
              id="staff-email"
              name="email"
              type="email"
              value={fields.email}
              onChange={(event) => setDraft({ ...fields, email: event.target.value })}
              error={errors.email}
              placeholder="colleague@example.com"
              autoComplete="off"
            />
          </Field>
        </div>

        <Button type="submit" size="sm" disabled={pending} className="justify-self-start">
          {pending ? (
            <>
              <Loader2 className="size-4 animate-spin" /> Adding
            </>
          ) : (
            "Add administrator"
          )}
        </Button>
      </form>
    </div>
  );
}
