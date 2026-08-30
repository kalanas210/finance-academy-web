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
 * A subset of the database's `payment_provider` enum: `paypal` is a later
 * session and never reaches these types. `manual` is a genuinely free lesson
 * (a gig priced 0 in the booking's currency) and `simulated` is the labelled
 * keyless mode, where the same server-side rows are written and no money
 * moves.
 */
export type CheckoutProvider = "stripe" | "payhere" | "simulated" | "manual";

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

/* ── POST /api/checkout/intent ──────────────────────────────────────────── */

export type CheckoutIntentRequest = {
  gigId: string;
  /** Must be one of the starts the availability endpoint offered. */
  startISO: string;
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
 * What a successful intent hands back.
 *
 * Exactly one of `stripe`, `payhere` and `simulated` is populated, chosen by
 * the server, and `provider` says which. A free lesson comes back with
 * `provider: "manual"` and the `simulated` payload filled in, because the free
 * case confirms through the same endpoint and needs the same one button; the
 * two are told apart by `provider`, never by which payload is present.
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
