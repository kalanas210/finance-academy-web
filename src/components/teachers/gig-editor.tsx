"use client";

import { useActionState, useState } from "react";
import { CalendarClock, Check, Info, Loader2, Pencil, Plus, Trash2, TriangleAlert } from "lucide-react";
import { Field, Select, TextArea, TextInput } from "@/components/booking/fields";
import { Button, ButtonLink } from "@/components/ui/button";
import { Empty, Notice, Panel, Pill } from "@/components/ui/panel";
import { Reveal } from "@/components/ui/reveal";
import { formatCurrency } from "@/lib/money";
import type { Currency } from "@/lib/regions";
import { deleteGigAction, saveGigAction, type ActionState } from "@/lib/teacher-actions";
import { CURRICULA, SUBJECTS } from "@/lib/teachers";
import { cn } from "@/lib/utils";

/**
 * The gig editor.
 *
 * The whole design of this screen turns on one rule: a gig carries four
 * prices, the teacher types every one of them, and a student pays the number
 * typed for their own currency. Nothing here converts a price. The figures
 * beside each box are a hint so a teacher is not doing arithmetic in their
 * head, and the copy says so plainly, once, at the top.
 *
 * The arithmetic is repeated in the client rather than imported because
 * `approximate()` lives in a server-only module. It is four lines and it is
 * display only, so a copy is cheaper than making the fx module isomorphic and
 * risking someone reaching for it in a pricing path later.
 */

export type EditorGig = {
  id: string;
  title: string;
  description: string;
  subject: string;
  curricula: string[];
  durationMinutes: number;
  type: "one_on_one" | "group";
  seatCapacity: number | null;
  status: "draft" | "live" | "paused" | "removed";
  prices: Record<Currency, number>;
};

export type PriceLimit = { currency: Currency; minPrice: number; maxPrice: number };

export type FxProp = {
  rates: Record<Currency, number>;
  /** ISO string, formatted here in UTC so server and client agree. */
  asOf: string;
  stale: boolean;
};

const CURRENCIES: Currency[] = ["LKR", "NZD", "AUD", "USD"];
const DURATIONS = [30, 45, 60, 90, 120];

const EMPTY: ActionState = {};

const GIG_STATUS: Record<
  EditorGig["status"],
  { label: string; tone: "ok" | "muted" | "neutral" }
> = {
  live: { label: "Live", tone: "ok" },
  draft: { label: "Draft", tone: "muted" },
  paused: { label: "Paused", tone: "neutral" },
  removed: { label: "Removed", tone: "muted" },
};

const TYPE_LABEL: Record<EditorGig["type"], string> = {
  one_on_one: "One to one",
  group: "Group class",
};

/* ── The form's own state ──────────────────────────────────────────────── */

type Draft = {
  id: string;
  title: string;
  subject: string;
  description: string;
  durationMinutes: string;
  type: EditorGig["type"];
  seatCapacity: string;
  curricula: string[];
  status: "draft" | "live";
  prices: Record<Currency, string>;
};

function blankDraft(): Draft {
  return {
    id: "",
    title: "",
    subject: "",
    description: "",
    durationMinutes: "60",
    type: "one_on_one",
    seatCapacity: "6",
    curricula: [],
    status: "draft",
    prices: { LKR: "", NZD: "", AUD: "", USD: "" },
  };
}

function draftFrom(gig: EditorGig): Draft {
  return {
    id: gig.id,
    title: gig.title,
    subject: gig.subject,
    description: gig.description,
    durationMinutes: String(gig.durationMinutes),
    type: gig.type,
    seatCapacity: gig.seatCapacity ? String(gig.seatCapacity) : "6",
    curricula: [...gig.curricula],
    /* The editor offers draft and live only, which is also all the server
       will accept, so anything else loads as a draft rather than pretending
       the box could put it back. */
    status: gig.status === "live" ? "live" : "draft",
    prices: {
      LKR: String(gig.prices.LKR),
      NZD: String(gig.prices.NZD),
      AUD: String(gig.prices.AUD),
      USD: String(gig.prices.USD),
    },
  };
}

/* ── The hint ──────────────────────────────────────────────────────────── */

function parseAmount(raw: string) {
  const value = Number(raw.replace(/[^0-9.]/g, ""));
  return Number.isFinite(value) ? value : NaN;
}

/** Display only. Rupees to the nearest hundred, everything else to the unit. */
function approximate(amount: number, from: Currency, to: Currency, rates: Record<Currency, number>) {
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const usd = amount / rates[from];
  const out = usd * rates[to];
  if (!Number.isFinite(out)) return null;
  return to === "LKR" ? Math.round(out / 100) * 100 : Math.round(out);
}

function comparisonFor(currency: Currency, raw: string, rates: Record<Currency, number>) {
  const amount = parseAmount(raw);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const others = CURRENCIES.filter((other) => other !== currency)
    .map((other) => {
      const value = approximate(amount, currency, other, rates);
      return value === null ? null : formatCurrency(value, other);
    })
    .filter((value): value is string => value !== null);

  return others.length > 0 ? others.join(", ") : null;
}

/* ── The editor ────────────────────────────────────────────────────────── */

export function GigEditor({
  gigs,
  guardrails,
  fx,
}: {
  gigs: EditorGig[];
  guardrails: PriceLimit[];
  fx: FxProp;
}) {
  const [state, formAction, pending] = useActionState(saveGigAction, EMPTY);
  const [draft, setDraft] = useState<Draft>(blankDraft);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  /* Clearing the form after a create, without an effect. useActionState hands
     back a fresh object for every completed submission, so a change of
     identity is the signal that one just finished. */
  const [seen, setSeen] = useState<ActionState>(state);
  if (seen !== state) {
    setSeen(state);
    if (state.ok && !draft.id) setDraft(blankDraft());
  }

  const errors = state.fieldErrors ?? {};
  const editing = Boolean(draft.id);

  const asOf = new Date(fx.asOf).toLocaleDateString("en-NZ", {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });

  function set<K extends keyof Draft>(key: K, value: Draft[K]) {
    setDraft((current) => ({ ...current, [key]: value }));
  }

  function setPrice(currency: Currency, value: string) {
    setDraft((current) => ({ ...current, prices: { ...current.prices, [currency]: value } }));
  }

  function toggleCurriculum(item: string) {
    setDraft((current) => ({
      ...current,
      curricula: current.curricula.includes(item)
        ? current.curricula.filter((value) => value !== item)
        : [...current.curricula, item],
    }));
  }

  return (
    <div className="grid gap-6">
      <Reveal>
        <Notice tone="info" icon={Info} title="Your four prices are the prices, exactly as typed">
          You set a price in each currency yourself, and a student is charged the number you typed
          for theirs. Nothing on this site converts a price, at checkout or anywhere else. The
          figures beside each box are a guide for you while you decide, taken from a public rate
          table on {asOf}.{" "}
          {fx.stale
            ? "We could not reach that table today, so those figures are the last ones we hold and may be out of date."
            : "They move day to day, and they never touch what a student pays."}
        </Notice>
      </Reveal>

      {/* ── What exists already ─────────────────────────────────────────── */}

      <Reveal delay={0.06}>
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h2 className="text-[1.125rem]">
            {gigs.length === 0
              ? "Your lessons"
              : `Your lessons, ${gigs.length} ${gigs.length === 1 ? "so far" : "in total"}`}
          </h2>
          {editing ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setDraft(blankDraft());
                setConfirmDelete(null);
              }}
            >
              <Plus className="size-4" /> Write a new one
            </Button>
          ) : null}
        </div>

        {gigs.length === 0 ? (
          <div className="mt-5">
            <Empty>
              Nothing here yet. Fill in the form below and your first lesson appears on your public
              profile the moment you set it live.
            </Empty>
          </div>
        ) : (
          <ul className="mt-5 grid gap-4">
            {gigs.map((gig) => {
              const badge = GIG_STATUS[gig.status];
              const isEditing = draft.id === gig.id;

              return (
                <li
                  key={gig.id}
                  className={cn(
                    "rounded-2xl border bg-white p-6 shadow-[var(--shadow-card)] transition-all duration-400 ease-[cubic-bezier(.16,1,.3,1)] sm:p-7",
                    isEditing ? "border-brand-400" : "border-line",
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
                    <div className="min-w-0">
                      <h3 className="text-[1.15rem]">{gig.title}</h3>
                      <p className="mt-1.5 text-[0.85rem] text-ink-500">
                        {gig.subject} · {gig.durationMinutes} minutes · {TYPE_LABEL[gig.type]}
                        {gig.type === "group" && gig.seatCapacity
                          ? `, ${gig.seatCapacity} seats`
                          : ""}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {isEditing ? <Pill tone="warn">Open in the form</Pill> : null}
                      <Pill tone={badge.tone}>{badge.label}</Pill>
                    </div>
                  </div>

                  {gig.curricula.length > 0 ? (
                    <p className="mt-3 text-[0.8rem] text-ink-400">
                      {gig.curricula.join(" · ")}
                    </p>
                  ) : null}

                  <dl className="mt-5 grid grid-cols-2 gap-3 border-t border-line pt-5 sm:grid-cols-4">
                    {CURRENCIES.map((currency) => (
                      <div key={currency}>
                        <dt className="text-[0.8rem] text-ink-400">{currency}</dt>
                        <dd className="mt-0.5 text-[0.9375rem] font-semibold text-ink-900">
                          {formatCurrency(gig.prices[currency], currency)}
                        </dd>
                      </div>
                    ))}
                  </dl>

                  <div className="mt-5 flex flex-wrap items-center gap-3">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setDraft(draftFrom(gig));
                        setConfirmDelete(null);
                        document.getElementById("gig-form")?.scrollIntoView({ block: "start" });
                      }}
                    >
                      <Pencil className="size-4" /> Edit
                    </Button>

                    {gig.type === "group" ? (
                      <ButtonLink
                        href={`/teacher/gigs/${gig.id}/occurrences`}
                        variant="outline"
                        size="sm"
                      >
                        <CalendarClock className="size-4" /> Schedule classes
                      </ButtonLink>
                    ) : null}

                    {confirmDelete === gig.id ? (
                      <form action={deleteGigAction} className="flex flex-wrap items-center gap-3">
                        <input type="hidden" name="gigId" value={gig.id} />
                        <span className="text-[0.85rem] text-ink-700">Delete this for good?</span>
                        <Button
                          type="submit"
                          variant="outline"
                          size="sm"
                          /* The confirmation is left standing on purpose.
                             Unmounting the form in the same click that
                             submits it is a race, and the row disappears on
                             its own once the action revalidates. */
                          onClick={() => {
                            if (draft.id === gig.id) setDraft(blankDraft());
                          }}
                        >
                          Yes, delete it
                        </Button>
                        <button
                          type="button"
                          onClick={() => setConfirmDelete(null)}
                          className="text-[0.85rem] font-semibold text-ink-500 underline-offset-4 transition-colors hover:text-ink-900 hover:underline"
                        >
                          Keep it
                        </button>
                      </form>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(gig.id)}
                        className="inline-flex items-center gap-2 text-[0.85rem] font-semibold text-ink-500 underline-offset-4 transition-colors hover:text-ink-900 hover:underline"
                      >
                        <Trash2 className="size-4" /> Delete
                      </button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Reveal>

      {/* ── The form ────────────────────────────────────────────────────── */}

      <Reveal delay={0.12}>
        <div id="gig-form" className="scroll-mt-28">
          <Panel title={editing ? "Edit this lesson" : "Write a new lesson"}>
            <form action={formAction} className="grid gap-5">
              <input type="hidden" name="gigId" value={draft.id} />

              {state.error ? (
                <Notice tone="warn" icon={TriangleAlert}>
                  {state.error}
                </Notice>
              ) : null}
              {state.ok ? (
                <Notice tone="ok" icon={Check}>
                  {state.ok}
                </Notice>
              ) : null}

              <div className="grid gap-5 sm:grid-cols-2">
                <Field
                  className="sm:col-span-2"
                  label="Title"
                  htmlFor="gig-title"
                  required
                  error={errors.title}
                  hint="What a student sees first. Say what they walk away with."
                >
                  <TextInput
                    id="gig-title"
                    name="title"
                    required
                    maxLength={140}
                    placeholder="NCEA Level 2 Accounting, exam technique"
                    value={draft.title}
                    onChange={(event) => set("title", event.target.value)}
                    error={errors.title}
                  />
                </Field>

                <Field label="Subject" htmlFor="gig-subject" required error={errors.subject}>
                  <Select
                    id="gig-subject"
                    name="subject"
                    required
                    value={draft.subject}
                    onChange={(event) => set("subject", event.target.value)}
                    error={errors.subject}
                  >
                    <option value="">Choose a subject</option>
                    {SUBJECTS.map((subject) => (
                      <option key={subject} value={subject}>
                        {subject}
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field
                  label="How long is a lesson?"
                  htmlFor="gig-duration"
                  required
                  error={errors.durationMinutes}
                >
                  <Select
                    id="gig-duration"
                    name="durationMinutes"
                    value={draft.durationMinutes}
                    onChange={(event) => set("durationMinutes", event.target.value)}
                    error={errors.durationMinutes}
                  >
                    {DURATIONS.map((minutes) => (
                      <option key={minutes} value={minutes}>
                        {minutes} minutes
                      </option>
                    ))}
                  </Select>
                </Field>

                <Field label="Who is it for?" htmlFor="gig-type">
                  <Select
                    id="gig-type"
                    name="type"
                    value={draft.type}
                    onChange={(event) =>
                      set("type", event.target.value === "group" ? "group" : "one_on_one")
                    }
                  >
                    <option value="one_on_one">One student, one to one</option>
                    <option value="group">A group class</option>
                  </Select>
                </Field>

                {draft.type === "group" ? (
                  <Field
                    label="Seats in the class"
                    htmlFor="gig-seats"
                    required
                    error={errors.seatCapacity}
                    hint="Between 2 and 50."
                  >
                    <TextInput
                      id="gig-seats"
                      name="seatCapacity"
                      inputMode="numeric"
                      value={draft.seatCapacity}
                      onChange={(event) => set("seatCapacity", event.target.value)}
                      error={errors.seatCapacity}
                    />
                  </Field>
                ) : null}

                <Field
                  className="sm:col-span-2"
                  label="What happens in the lesson?"
                  htmlFor="gig-description"
                  hint="A few sentences. What you cover, how you work, what a student should bring."
                >
                  <TextArea
                    id="gig-description"
                    name="description"
                    rows={5}
                    maxLength={4000}
                    placeholder="We work through past papers together, one question at a time…"
                    value={draft.description}
                    onChange={(event) => set("description", event.target.value)}
                  />
                </Field>

                <div className="sm:col-span-2">
                  <p className="mb-2 text-[0.8rem] font-semibold text-ink-700">
                    Which curriculums does this suit?
                  </p>
                  <div className="flex flex-wrap gap-2">
                    {CURRICULA.map((item) => {
                      const checked = draft.curricula.includes(item);
                      return (
                        <label
                          key={item}
                          className={cn(
                            "inline-flex cursor-pointer items-center gap-2 rounded-[6px] border px-3 py-2 text-[0.85rem] font-semibold transition-colors duration-200 focus-within:ring-4 focus-within:ring-brand-100",
                            checked
                              ? "border-brand-400 bg-brand-50 text-brand-700"
                              : "border-line-strong bg-white text-ink-700 hover:border-brand-300",
                          )}
                        >
                          <input
                            type="checkbox"
                            name="curricula"
                            value={item}
                            checked={checked}
                            onChange={() => toggleCurriculum(item)}
                            className="sr-only"
                          />
                          <span
                            aria-hidden
                            className={cn(
                              "grid size-4 place-items-center rounded-full",
                              checked ? "bg-brand-100 text-brand-700" : "bg-canvas-2 text-ink-300",
                            )}
                          >
                            {checked ? <Check className="size-2.5" strokeWidth={3.5} /> : null}
                          </span>
                          {item}
                        </label>
                      );
                    })}
                  </div>
                  <p className="mt-2 text-[0.78rem] text-ink-400">
                    Optional. Pick as many as fit, it helps students find you.
                  </p>
                </div>
              </div>

              {/* ── Prices ─────────────────────────────────────────────── */}

              <div className="rounded-xl border border-line bg-canvas p-5 sm:p-6">
                <h3 className="text-[1.0625rem] font-semibold text-ink-900">
                  Your price, per currency
                </h3>
                <p className="mt-1.5 text-[0.85rem] leading-relaxed text-ink-500">
                  Four numbers, all yours. A student in Sri Lanka pays the rupee figure, a student
                  in New Zealand pays the dollar figure, and neither is worked out from the other.
                </p>

                <div className="mt-5 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                  {guardrails.map((limit) => {
                    const id = `gig-price-${limit.currency}`;
                    const name = `price_${limit.currency}`;
                    const error = errors[name];
                    const comparison = comparisonFor(
                      limit.currency,
                      draft.prices[limit.currency],
                      fx.rates,
                    );

                    return (
                      <div key={limit.currency}>
                        <Field
                          label={`Price in ${limit.currency}`}
                          htmlFor={id}
                          required
                          error={error}
                          hint={`Between ${formatCurrency(limit.minPrice, limit.currency)} and ${formatCurrency(limit.maxPrice, limit.currency)}.`}
                        >
                          <TextInput
                            id={id}
                            name={name}
                            inputMode="decimal"
                            required
                            placeholder="0"
                            value={draft.prices[limit.currency]}
                            onChange={(event) => setPrice(limit.currency, event.target.value)}
                            error={error}
                            aria-describedby={comparison ? `${id}-fx` : undefined}
                          />
                        </Field>

                        {comparison ? (
                          <p id={`${id}-fx`} className="mt-1.5 text-[0.78rem] leading-relaxed text-ink-500">
                            Roughly {comparison} today. A guide only, never charged.
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-5 sm:grid-cols-2">
                <Field
                  label="Show this on your profile?"
                  htmlFor="gig-status"
                  hint="A draft is only visible to you."
                >
                  <Select
                    id="gig-status"
                    name="status"
                    value={draft.status}
                    onChange={(event) =>
                      set("status", event.target.value === "live" ? "live" : "draft")
                    }
                  >
                    <option value="draft">Keep it a draft</option>
                    <option value="live">Yes, put it live</option>
                  </Select>
                </Field>
              </div>

              <div className="flex flex-wrap items-center gap-3 border-t border-line pt-5">
                <Button type="submit" disabled={pending}>
                  {pending ? (
                    <>
                      <Loader2 className="size-4 animate-spin" /> Saving
                    </>
                  ) : editing ? (
                    "Save changes"
                  ) : (
                    "Create this lesson"
                  )}
                </Button>

                {editing ? (
                  <button
                    type="button"
                    onClick={() => setDraft(blankDraft())}
                    className="text-[0.85rem] font-semibold text-ink-500 underline-offset-4 transition-colors hover:text-ink-900 hover:underline"
                  >
                    Stop editing this one
                  </button>
                ) : null}
              </div>
            </form>
          </Panel>
        </div>
      </Reveal>
    </div>
  );
}
