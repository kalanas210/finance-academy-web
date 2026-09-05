"use client";

import { useMemo, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert } from "lucide-react";

import { Field, Select, TextArea, TextInput } from "@/components/booking/fields";
import { BankTransferPayment } from "@/components/checkout/bank-transfer-payment";
import { StripePayment } from "@/components/checkout/stripe-payment";
import { useRegion } from "@/components/regions/region-provider";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/panel";
import type { StripeCheckoutPayload } from "@/lib/booking/order-checkout";
import { currencyFor, formatCurrency, gigPrices, priceFor } from "@/lib/money";

/**
 * "Choose a subject, choose hours, see the price, pay." The student-facing
 * half of BUILD-PLAYBOOK-V2.md §5.2. No teacher and no time is chosen here at
 * all: an admin assigns both later from that teacher's declared availability
 * (S11).
 *
 * S10 added the payment-method choice below the price. Card keeps S9's
 * exact path (`/api/orders/intent`, `<StripePayment>` or the simulated
 * fallback). Bank transfer skips that endpoint entirely and mounts
 * `<BankTransferPayment mode="new">`, which posts straight to
 * `/api/orders/bank-transfer` and creates its own order server-side once a
 * slip is actually attached - there is no `startOrderCheckout` call on this
 * branch at all.
 *
 * The category tree arrives once, whole, from the server (`/courses/page.tsx`
 * calls `activeCategoryTree()` and attaches each leaf's courses), because S8's
 * own doc comment on `categoryTree()` already established this is a small
 * admin taxonomy, not a deep or wide one worth a client-side round trip per
 * level. Everything below is cascading selection over that one tree, in
 * memory.
 */

export type CourseOption = {
  id: string;
  name: string;
  description: string | null;
  priceLkr: number;
  priceNzd: number;
  priceAud: number;
  priceUsd: number;
};

export type CatalogNode = {
  id: string;
  name: string;
  children: CatalogNode[];
  /** Populated only on a leaf node (no children). Empty everywhere else. */
  courses: CourseOption[];
};

/** Flagged, not client-confirmed: BUILD-PLAYBOOK-V2.md's OQ5 leaves the exact
    bound undecided. Kept in sync by hand with the matching constants in
    `src/lib/booking/order-checkout.ts`, which this client component cannot
    import directly (that module is server-only). */
const MIN_HOURS = 1;
const MAX_HOURS = 50;
const HOURS_STEP = 0.5;

type OrderIntentSuccess =
  | { reference: string; provider: "stripe"; stripe: StripeCheckoutPayload }
  /** No payment keys configured here: the order row exists and is real, but
      there is no PaymentIntent to confirm. `onSubmit` posts straight to
      `/api/orders/[reference]/simulate` instead of rendering `<StripePayment>`,
      the same labelled keyless degradation every other checkout in this
      codebase falls back to. */
  | { reference: string; provider: "simulated" };
type OrderIntentError = { error: string; message: string };

/** Finds the chosen node at each cascading level, root to leaf, stopping at
    the first level with no selection or an id that no longer resolves (the
    tree can only shrink between renders if the page is reloaded, so this is
    defensive rather than expected). */
function resolvePath(catalog: CatalogNode[], selection: string[]): CatalogNode[] {
  const path: CatalogNode[] = [];
  let level = catalog;
  for (const id of selection) {
    const node = level.find((n) => n.id === id);
    if (!node) break;
    path.push(node);
    level = node.children;
  }
  return path;
}

export function CourseOrderForm({ catalog }: { catalog: CatalogNode[] }) {
  const { region } = useRegion();
  const currency = currencyFor(region);
  const router = useRouter();

  const [selection, setSelection] = useState<string[]>([]);
  const [courseId, setCourseId] = useState("");
  const [hours, setHours] = useState("1");
  const [comment, setComment] = useState("");
  const [paymentMethod, setPaymentMethod] = useState<"card" | "bank_transfer">("card");

  const [pending, setPending] = useState(false);
  /** Set only on the keyless path, while the simulated confirmation is in
      flight, so the reader sees something other than a form that looks stuck. */
  const [confirmingSimulated, setConfirmingSimulated] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [paying, setPaying] = useState<{ reference: string; stripe: StripeCheckoutPayload } | null>(
    null,
  );

  const path = useMemo(() => resolvePath(catalog, selection), [catalog, selection]);
  const leaf = path.length > 0 ? path[path.length - 1] : null;
  const isLeaf = leaf !== null && leaf.children.length === 0;
  const course = isLeaf ? (leaf?.courses.find((c) => c.id === courseId) ?? null) : null;

  const hoursNumber = Number(hours);
  const hoursValid =
    Number.isFinite(hoursNumber) &&
    hoursNumber >= MIN_HOURS &&
    hoursNumber <= MAX_HOURS &&
    Math.abs(hoursNumber / HOURS_STEP - Math.round(hoursNumber / HOURS_STEP)) < 1e-6;

  const pricePerHour = course ? priceFor(region, gigPrices(course)) : 0;
  const total = course && hoursValid ? pricePerHour * hoursNumber : null;

  /* One select per depth, plus one more once the chain reaches a leaf. Each
     level's choice clears everything picked below it: choosing a different
     top-level subject must not leave a stale, mismatched course selected. */
  function chooseAt(depth: number, id: string) {
    setSelection((prev) => [...prev.slice(0, depth), id]);
    setCourseId("");
    setFormError(null);
  }

  if (paying) {
    return (
      <StripePayment
        payload={paying.stripe}
        reference={paying.reference}
        amountLabel={total !== null ? formatCurrency(total, currency) : ""}
        confirmedHref={`/account/orders/${paying.reference}`}
      />
    );
  }

  if (confirmingSimulated) {
    return (
      <Notice tone="info" role="status">
        Confirming your order. No payment keys are configured here, so this checkout is running in
        simulated mode: no card is charged and no money moves. The order is created for real and
        the receipt is labelled as simulated.
      </Notice>
    );
  }

  /** Runs only on the keyless path, once `/api/orders/intent` itself has
      already answered `provider: "simulated"`. A separate function, not
      folded into `onSubmit`, so a retry from the confirming screen (a failed
      fetch, say) does not re-mint a second order for the same submission. */
  async function confirmSimulated(reference: string) {
    setConfirmingSimulated(reference);
    setFormError(null);

    try {
      const response = await fetch(`/api/orders/${reference}/simulate`, { method: "POST" });
      const body: { error?: string; message?: string } = await response.json().catch(() => ({}));

      if (!response.ok) {
        setFormError(body.message ?? "Something went wrong. Please try again.");
        setConfirmingSimulated(null);
        return;
      }

      router.push(`/account/orders/${reference}`);
    } catch {
      setFormError(
        "Something went wrong reaching the server. Nothing has been charged. Please try again.",
      );
      setConfirmingSimulated(null);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    /* The bank-transfer branch has its own submit button
       (`<BankTransferPayment>`'s own "Submit slip"), which is not a
       type="submit" control, but pressing Enter in the hours or comment
       field still bubbles up to this handler. Refusing here keeps that key
       press from silently starting a Stripe/simulated order while "Bank
       transfer" is the selected method. */
    if (paymentMethod !== "card") return;
    if (!course || !hoursValid || pending) return;

    setPending(true);
    setFormError(null);

    try {
      const response = await fetch("/api/orders/intent", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ courseId: course.id, hours: hoursNumber, comment }),
      });
      const body: OrderIntentSuccess | OrderIntentError = await response.json();

      if (!response.ok || "error" in body) {
        setFormError(
          "message" in body ? body.message : "Something went wrong. Please try again.",
        );
        setPending(false);
        return;
      }

      if (body.provider === "simulated") {
        setPending(false);
        await confirmSimulated(body.reference);
        return;
      }

      setPaying({ reference: body.reference, stripe: body.stripe });
    } catch {
      setFormError(
        "Something went wrong reaching the server. Nothing has been charged. Please try again.",
      );
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-5">
      {formError ? (
        <Notice tone="warn" icon={CircleAlert} role="alert">
          {formError}
        </Notice>
      ) : null}

      {catalog.length === 0 ? (
        <Notice tone="info">
          There are no courses on sale right now. Please check back shortly, or contact us.
        </Notice>
      ) : (
        <>
          {renderLevels(catalog, selection, chooseAt)}

          {isLeaf ? (
            <Field label="Course" htmlFor="course-order-course">
              <Select
                id="course-order-course"
                value={courseId}
                onChange={(event) => setCourseId(event.target.value)}
              >
                <option value="">Choose a course</option>
                {leaf?.courses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </Field>
          ) : null}
        </>
      )}

      {course ? (
        <>
          <Field
            label="How many hours"
            htmlFor="course-order-hours"
            hint={`Between ${MIN_HOURS} and ${MAX_HOURS} hours, in half-hour steps.`}
          >
            <TextInput
              id="course-order-hours"
              type="number"
              min={MIN_HOURS}
              max={MAX_HOURS}
              step={HOURS_STEP}
              inputMode="decimal"
              value={hours}
              onChange={(event) => setHours(event.target.value)}
            />
          </Field>

          <Field
            label="Anything we should know"
            htmlFor="course-order-comment"
            hint="Optional. Goals, a syllabus, or anything that helps us match a teacher."
          >
            <TextArea
              id="course-order-comment"
              rows={3}
              maxLength={2000}
              value={comment}
              onChange={(event) => setComment(event.target.value)}
            />
          </Field>

          <div className="rounded-2xl border border-line bg-canvas-2 px-6 py-5">
            <p className="text-[0.8rem] font-semibold text-ink-500">Total</p>
            <p className="mt-1 text-[1.5rem] font-semibold text-ink-900">
              {total !== null ? formatCurrency(total, currency) : "-"}
            </p>
            <p className="mt-1 text-[0.8rem] text-ink-400">
              {formatCurrency(pricePerHour, currency)} per hour
            </p>
          </div>

          <fieldset className="grid gap-2.5 sm:grid-cols-2">
            <legend className="mb-2.5 text-[0.8rem] font-semibold text-ink-700">
              How would you like to pay
            </legend>
            <label className="flex cursor-pointer gap-3 rounded-xl border border-line bg-canvas p-3.5 transition-colors has-[:checked]:border-brand-400 has-[:checked]:bg-brand-50">
              <input
                type="radio"
                name="paymentMethod"
                value="card"
                checked={paymentMethod === "card"}
                onChange={() => setPaymentMethod("card")}
                className="mt-0.5 size-4 shrink-0 accent-brand-600"
              />
              <span>
                <span className="block text-[0.9rem] font-semibold text-ink-900">Card</span>
                <span className="mt-1 block text-[0.8rem] leading-relaxed text-ink-500">
                  Pay now, straight away.
                </span>
              </span>
            </label>
            <label className="flex cursor-pointer gap-3 rounded-xl border border-line bg-canvas p-3.5 transition-colors has-[:checked]:border-brand-400 has-[:checked]:bg-brand-50">
              <input
                type="radio"
                name="paymentMethod"
                value="bank_transfer"
                checked={paymentMethod === "bank_transfer"}
                onChange={() => setPaymentMethod("bank_transfer")}
                className="mt-0.5 size-4 shrink-0 accent-brand-600"
              />
              <span>
                <span className="block text-[0.9rem] font-semibold text-ink-900">Bank transfer</span>
                <span className="mt-1 block text-[0.8rem] leading-relaxed text-ink-500">
                  Transfer the amount yourself, then upload a receipt for us to check.
                </span>
              </span>
            </label>
          </fieldset>

          {paymentMethod === "card" ? (
            <Button type="submit" disabled={!hoursValid || pending} className="justify-self-start">
              {pending ? "Starting checkout" : `Pay ${total !== null ? formatCurrency(total, currency) : ""}`}
            </Button>
          ) : hoursValid ? (
            <BankTransferPayment mode="new" courseId={course.id} hours={hoursNumber} comment={comment} />
          ) : (
            <p className="text-[0.85rem] text-ink-500">
              Choose a valid number of hours above first.
            </p>
          )}
        </>
      ) : null}
    </form>
  );
}

/** One Select per cascading level, root to the deepest chosen node. */
function renderLevels(
  catalog: CatalogNode[],
  selection: string[],
  chooseAt: (depth: number, id: string) => void,
) {
  const levels: { nodes: CatalogNode[]; depth: number }[] = [];
  let nodes = catalog;
  let depth = 0;

  while (nodes.length > 0) {
    levels.push({ nodes, depth });
    const chosenId = selection[depth];
    if (!chosenId) break;
    const chosen = nodes.find((n) => n.id === chosenId);
    if (!chosen || chosen.children.length === 0) break;
    nodes = chosen.children;
    depth += 1;
  }

  return levels.map(({ nodes: levelNodes, depth: levelDepth }) => (
    <Field key={levelDepth} label={levelDepth === 0 ? "Subject" : "Narrow it down"} htmlFor={`course-order-level-${levelDepth}`}>
      <Select
        id={`course-order-level-${levelDepth}`}
        value={selection[levelDepth] ?? ""}
        onChange={(event) => chooseAt(levelDepth, event.target.value)}
      >
        <option value="">Choose one</option>
        {levelNodes.map((node) => (
          <option key={node.id} value={node.id}>
            {node.name}
          </option>
        ))}
      </Select>
    </Field>
  ));
}
