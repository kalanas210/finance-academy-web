import type { Slot, SlotPolicy } from "@/lib/booking/slots";
import type { Currency, RegionId } from "@/lib/regions";

/**
 * Every shape that crosses the browser/server boundary in the booking flow.
 *
 * One module, imported by the route handlers AND by the client components, so
 * a change on either side is a compile error on the other rather than a field
 * that quietly reads `undefined` in production. This is deliberately the only
 * place these shapes are written down: the previous flow described its request
 * body in one file and its response in another, and the two drifted.
 *
 * Pure and type-only. No `server-only`, no Drizzle, no `next/*`, so a client
 * component can import it without dragging the database into the bundle.
 *
 * A note on trust, because it is the whole point of this file: nothing the
 * browser sends here is authoritative. `CheckoutIntentRequest` carries a gig
 * id and a start instant, and that is all it is allowed to carry. The price,
 * the currency, the region, the commission and the teacher are all derived on
 * the server from the gig row. An amount in a request body is a suggestion
 * from a stranger.
 */

/**
 * How a checkout is being paid for.
 *
 * Exactly the database's `payment_provider` enum. `paypal` landed in S7: a
 * second button beside Stripe for every region except `lk`, never a provider
 * `providerFor` itself chooses (see `checkout.ts`), so a hold's own `provider`
 * column is still always `stripe` even when the student ends up paying with
 * PayPal. `manual` is a genuinely free lesson (a gig priced 0 in the booking's
 * currency) and `simulated` is the labelled keyless mode, where the same
 * server-side rows are written and no money moves.
 */
export type CheckoutProvider = "stripe" | "payhere" | "paypal" | "simulated" | "manual";

/* ── GET /api/gigs/[gigId]/availability ─────────────────────────────────── */

export type AvailabilityResponse = {
  gigId: string;
  teacherProfileId: string;
  teacherSlug: string;
  teacherName: string;
  teacherTimezone: string;
  studentTimezone: string;
  durationMinutes: number;
  gigType: "one_on_one" | "group";
  policy: SlotPolicy;
  /** Only days with at least one slot are present. Keys sorted ascending. */
  days: Record<string, Slot[]>;
  /** yyyy-MM-dd -> count, for BookingCalendar. */
  counts: Record<string, number>;
  /** ISO UTC. The instant the grid was computed. */
  generatedAt: string;
};

/* ── GET /api/gigs/[gigId]/occurrences ───────────────────────────────────── */

/**
 * One scheduled occurrence of a group gig, as the seat-booking UI sees it.
 *
 * `seatsRemaining` and `full` are a courtesy, not the authoritative capacity
 * guard: they can be a few seconds stale under concurrent bookings, and the
 * guard that actually decides whether a payment creates a booking is a
 * row-locked count inside `fulfilPayment`. This is what disables a full
 * occurrence's button before a student ever reaches checkout, which is a
 * kindness, not a security boundary.
 */
export type GroupOccurrenceSummary = {
  lessonSessionId: string;
  /** ISO UTC. */
  startsAt: string;
  /** ISO UTC. */
  endsAt: string;
  seatCapacity: number;
  seatsRemaining: number;
  full: boolean;
};

export type GroupOccurrencesResponse = {
  occurrences: GroupOccurrenceSummary[];
};

/* ── POST /api/checkout/intent ──────────────────────────────────────────── */

export type CheckoutIntentRequest = {
  gigId: string;
  /**
   * Must be one of the starts the availability endpoint offered.
   *
   * Required for a one-to-one booking. Omitted for a group seat booking,
   * which sends `lessonSessionId` instead: a group occurrence's time is
   * whatever the teacher scheduled, not a start picked out of a freshly
   * generated grid.
   */
  startISO?: string;
  /**
   * S7 groups. The occurrence's `lesson_sessions` id, from
   * `GET /api/gigs/[gigId]/occurrences`. Present only for a group seat
   * booking, and mutually exclusive with `startISO`: exactly one of the two
   * is set, and which one decides whether `/api/checkout/intent` calls
   * `startCheckout` or `startGroupCheckout`.
   */
  lessonSessionId?: string;
  /** The student's IANA zone. Stamped onto the booking for receipts. */
  timezone: string;
  /** Optional note to the teacher. Capped at 500 characters server-side. */
  note?: string;
};

export type StripeCheckoutPayload = {
  publishableKey: string;
  clientSecret: string;
  returnUrl: string;
};

export type PayHereCheckoutPayload = {
  sandbox: boolean;
  merchantId: string;
  /** Equals the booking reference. There is only ever one reference. */
  orderId: string;
  /** Major units, two decimals, exactly the string that was hashed. */
  amount: string;
  currency: string;
  hash: string;
  notifyUrl: string;
  returnUrl: string;
  cancelUrl: string;
  items: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  country: string;
};

export type SimulatedCheckoutPayload = {
  /** Why the flow is simulated, shown to the reader verbatim. */
  reason: string;
  /** POST here to confirm. Always /api/checkout/<reference>/simulate. */
  confirmUrl: string;
};

/**
 * PayPal is additive, never exclusive: unlike Stripe/PayHere/simulated, this
 * payload can appear ALONGSIDE `stripe`, as a second way to pay the very same
 * hold. `provider` therefore stays `"stripe"` when this is present; it is
 * never itself the value of `provider`, because `providerFor` (checkout.ts)
 * never chooses PayPal, it only offers it beside whatever it did choose.
 */
export type PayPalCheckoutPayload = {
  /**
   * `NEXT_PUBLIC_PAYPAL_CLIENT_ID`, echoed back rather than read a second
   * time from the browser's own copy of the env var, so the SDK is always
   * mounted with the exact id the server used to decide PayPal is on offer.
   */
  clientId: string;
  /** Always equal to the intent's own `currency`. The SDK needs it up front
      to render its button; the actual figure is set server-side when the
      order is created, from the hold, never from anything the SDK computes. */
  currency: string;
};

/**
 * What a successful intent hands back.
 *
 * Exactly one of `stripe`, `payhere` and `simulated` is populated, chosen by
 * the server, and `provider` says which. A free lesson comes back with
 * `provider: "manual"` and the `simulated` payload filled in, because the free
 * case confirms through the same endpoint and needs the same one button; the
 * two are told apart by `provider`, never by which payload is present.
 *
 * `paypal` is the one exception to "exactly one": it rides beside `stripe`
 * when PayPal is on offer for the hold's region (never `lk`, and never at all
 * with the env vars unset), so a student sees two ways to pay one hold rather
 * than being asked to choose a provider up front.
 */
export type CheckoutIntentResponse = {
  reference: string;
  provider: CheckoutProvider;
  region: RegionId;
  currency: Currency;
  amountMinor: number;
  /** Already formatted, e.g. "LKR 25,000" or "NZ$140". */
  amountLabel: string;
  /** ISO UTC. */
  startsAt: string;
  endsAt: string;
  /** The student's zone, echoed back. */
  timezone: string;
  /** ISO UTC. When the hold lapses. */
  expiresAt: string;
  gig: { id: string; title: string; subject: string; durationMinutes: number };
  teacher: { slug: string; displayName: string; timezone: string };
  stripe?: StripeCheckoutPayload;
  payhere?: PayHereCheckoutPayload;
  simulated?: SimulatedCheckoutPayload;
  paypal?: PayPalCheckoutPayload;
};

export type CheckoutErrorCode =
  | "not_signed_in"
  | "consent_required"
  | "account_suspended"
  | "gig_unavailable"
  | "group_not_supported"
  | "slot_unavailable"
  | "slot_taken"
  | "too_many_holds"
  | "price_unavailable"
  | "provider_unavailable"
  | "database_unavailable"
  | "bad_request";

export type CheckoutErrorResponse = {
  error: CheckoutErrorCode;
  /** Reader-facing. Sentence case, no em dashes. */
  message: string;
};

/* ── GET /api/checkout/[reference]/status ───────────────────────────────── */

/**
 * Where a checkout has got to, as far as the server is concerned.
 *
 * `expired` is not final. A hold that ran out of time but was never taken over
 * by another student still fulfils if the provider reports success, so this
 * state means "we have stopped waiting", not "your money is gone".
 */
export type CheckoutState = "pending" | "confirmed" | "failed" | "taken" | "expired";

export type CheckoutStatusResponse = {
  reference: string;
  state: CheckoutState;
  provider: CheckoutProvider;
  bookingId: string | null;
  /** /account/bookings/<reference>, or null while pending. */
  bookingHref: string | null;
  /**
   * ISO UTC, or an empty string when there is nothing to report.
   *
   * The four below come from the slot reservation. A `taken` answer means
   * another student took that reservation over, so no lesson time survives and
   * all four are empty. `expiresAt` alone is empty in the rarer case where the
   * reservation is gone but the booking it produced is not. Inventing a
   * plausible instant would read as a real booking, so empty is the honest
   * answer: render `message` instead, and never pass an empty one to
   * `new Date`. Only a `pending` answer is worth reading a countdown from.
   */
  startsAt: string;
  endsAt: string;
  timezone: string;
  expiresAt: string;
  /** Reader-facing. Sentence case, no em dashes. Always populated. */
  message: string;
};

/* ── POST /api/paypal/create, POST /api/paypal/capture ──────────────────── */

/**
 * The PayPal button's `createOrder` calls this with nothing but the
 * reference: the amount and currency it charges come from the hold on the
 * server, never from the browser, exactly like every other money-affecting
 * call in this flow.
 */
export type PayPalCreateOrderRequest = { reference: string };
export type PayPalCreateOrderResponse = { orderId: string };

/** The button's `onApprove` calls this with the order id PayPal handed back
    after the buyer approved. Everything else is looked up server-side from
    the order itself. */
export type PayPalCaptureRequest = { orderId: string };

/**
 * `ok: true` means `fulfilPayment` reached `created` or `already_fulfilled`,
 * so the reader is sent on to the same `/checkout/confirmed/<reference>`
 * waiting page every other provider uses. `ok: false` covers both "PayPal
 * itself would not settle the payment" and "the payment settled but the
 * booking was refused", which is why the message is written to cover both:
 * the reader cannot tell which happened from this response alone, and the
 * confirmed page is what actually answers that question from the server's
 * own rows.
 */
export type PayPalCaptureResponse =
  | { ok: true; reference: string }
  | { ok: false; message: string };

/* ── What the emails need. Built by fulfilment, consumed by email.ts. ────── */

export type BookingNotification = {
  reference: string;
  bookingId: string;
  lessonSessionId: string;
  studentName: string;
  studentEmail: string;
  teacherName: string;
  teacherEmail: string;
  gigTitle: string;
  subject: string;
  /** ISO UTC. */
  startsAt: string;
  endsAt: string;
  durationMinutes: number;
  studentTimezone: string;
  teacherTimezone: string;
  region: RegionId;
  currency: Currency;
  amountMinor: number;
  provider: CheckoutProvider;
  /** Absolute. siteUrl() + /account/bookings/<reference>. */
  manageUrl: string;
  /**
   * Absolute. siteUrl() + /lessons/<lessonSessionId>, and the ONLY join link
   * this platform issues: the lesson runs on Whereby inside that page, so there
   * is no external meeting url to put in an email or a calendar file.
   *
   * An empty string when the booking has no lesson session, which is only true
   * of a legacy guest row from the retired single-tutor wizard. The templates
   * and the `.ics` builder both test for truthiness and simply leave the link
   * out, rather than emitting a "/lessons/" that goes nowhere.
   */
  lessonUrl: string;
  /** bookings.ics_sequence at the time of sending. */
  icsSequence: number;
};
