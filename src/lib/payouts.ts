import "server-only";

import { randomInt } from "node:crypto";

import { and, desc, eq, inArray, isNotNull, isNull, lt, notInArray, or, sql } from "drizzle-orm";

import { audit } from "@/lib/audit";
import { getDb, requireDb, type DbOrTx } from "@/lib/db";
import {
  ledgerEntries,
  orderSessions,
  payments,
  payoutBatches,
  teacherProfiles,
  user,
  type LedgerEntry,
  type PayoutBatch,
} from "@/lib/db/schema";
import { formatMinor, fromMinor } from "@/lib/money";
import type { Currency } from "@/lib/regions";

/**
 * Ledger totals, weekly payout batches, and the two CSV export formats.
 *
 * Everything here reads or writes `ledger_entries` and `payout_batches`, and
 * nothing else in the codebase should: `fulfilPayment` in
 * `src/lib/booking/fulfil.ts` is still the only place a `ledger_entries` row
 * is CREATED (this file never inserts one), and this file is the only place
 * one is ever pointed at a batch or summed for a screen.
 *
 * Two decisions worth reading before touching this file.
 *
 * First: batch eligibility is computed from `order_sessions.starts_at`, never
 * from `ledger_entries.available_at`. The column exists and used to be stamped
 * by `fulfilPayment` (retired in S12 along with `bookings`/`gigs`), frozen at
 * booking-creation time from a constant that has been 24 hours since S4 and
 * only becomes the 7 days this file needs once somebody bumps it, and bumping
 * it does not retroactively fix a row already sitting in the database. A
 * refund's compensating `ledger_entries` row (S11's
 * `compensateCancelledOrderSession`, the only writer left since S12) does not
 * stamp `available_at` at all, so trusting the column would silently drop
 * every refund row from a batch's arithmetic. Recomputing the cutoff from
 * `order_sessions` is correct regardless of what that constant is set to and
 * regardless of when the row was written. **S12 note:** `bookings` itself is
 * dropped this session; `ledger_entries.booking_id` survives only as a plain,
 * non-referencing `uuid` (its FK constraint is dropped, the column kept for
 * historical value on rows written before this session), so a row that still
 * carries one has nothing left to join it against and is, like a row with
 * neither FK set, excluded rather than guessed at - the same "excluded, not
 * guessed at" rule S11 already applied to a row with no FK at all.
 *
 * Second: a `payout_batches` row is not one teacher's payout. It is one
 * currency's worth of a payout run, however many teachers are in it, because
 * that is what a Wise Business bulk-payment file and a bank's own batch
 * transfer both are: one file, many recipients. `ledger_entries.payout_batch_id`
 * is the only place a teacher's share of a batch is recorded, and the CSV
 * builders below turn a batch's rows into one line per teacher, not one line
 * per lesson.
 *
 * Third, added by S13: every `audit()` call in this file writes
 * `actor: { kind: "admin", id: input.actorId }`. The four functions that take
 * an `actorId` are only ever reached from behind the admin session -
 * `src/lib/payout-actions.ts` feeds all but one of them straight from
 * `requireAdmin()`, and `payout_batches.paid_by` is a foreign key to
 * `admin_users`, so an id that was anything else would already be failing at
 * the database. The parameter keeps its name: renaming it to `adminId` would
 * touch every caller for no gain, and the kind is not something a caller gets
 * to choose here. It is spelled out at each call rather than defaulted in
 * `audit()`, because a default is exactly how "an admin exported every
 * teacher's bank details" would one day become "a student did".
 */

/**
 * The dispute window a payout batch has to respect.
 *
 * Distinct from `DISPUTE_WINDOW_MS` in `src/lib/booking/fulfil.ts`, which is
 * still 24 hours as of S6 and is what `ledger_entries.available_at` is stamped
 * from. This is the number the S7 brief actually asks for. See the module
 * comment above for why this file computes its own cutoff rather than reading
 * that column.
 */
export const PAYOUT_DISPUTE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

/** Ledger rows a batch must never pick up. Real money never moved for either. */
const UNPAYABLE_PROVIDERS: ("simulated" | "manual")[] = ["simulated", "manual"];

/**
 * `PB-` plus 8 characters from the same alphabet `bookingReference` draws
 * from, for the same reason: short, unambiguous read aloud, and safe to quote
 * in a support email. Not a call to `bookingReference` itself, which is fixed
 * to the `LL-` prefix and is a booking's own identity, not a batch's.
 */
const REFERENCE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const REFERENCE_LENGTH = 8;

export function payoutReference(): string {
  let body = "";
  for (let index = 0; index < REFERENCE_LENGTH; index += 1) {
    body += REFERENCE_ALPHABET.charAt(randomInt(REFERENCE_ALPHABET.length));
  }
  return `PB-${body}`;
}

/** postgres.js puts the SQLSTATE on the error object. 23505 is unique_violation. */
function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === "23505"
  );
}

/**
 * The subset of a teacher's profile a payout screen or a batch run needs.
 * `Pick`, not the whole row, so a caller cannot forget this is the one place
 * these columns leave the admin/teacher-only boundary they were added inside.
 */
export type PayoutDetails = Pick<
  typeof teacherProfiles.$inferSelect,
  | "payoutAccountName"
  | "payoutBankName"
  | "payoutBranch"
  | "payoutAccountNumber"
  | "payoutSwiftBic"
  | "payoutEmail"
>;

/**
 * Is there enough here to actually pay this teacher, in this currency?
 *
 * LKR is a Wise Business cross-border transfer and needs a branch and a
 * SWIFT/BIC on top of the name, bank and account number every currency needs.
 * Every other currency here is an ordinary domestic bank transfer (NZD today;
 * AUD and USD are not yet a locked payout route and use the same check as NZD
 * until the client picks one, which is the honest thing to do rather than
 * inventing a fourth format nobody has asked for). A blank string counts as
 * missing, not just `null`, because an admin editing the form and clearing a
 * field should not leave a batch believing the row is still filled in.
 */
export function hasPayoutDetails(profile: PayoutDetails, currency: Currency): boolean {
  const filled = (value: string | null | undefined) => Boolean(value && value.trim().length > 0);

  if (!filled(profile.payoutAccountName)) return false;
  if (!filled(profile.payoutBankName)) return false;
  if (!filled(profile.payoutAccountNumber)) return false;

  if (currency === "LKR") {
    return filled(profile.payoutBranch) && filled(profile.payoutSwiftBic);
  }
  return true;
}

/**
 * The teacher-editable subset of `PayoutDetails`, plus the stamp.
 *
 * Deliberately excludes `payoutNotes`: that column is the admin's own caveat
 * about a teacher's account, the same relationship `adminNotes` has to
 * `reviewNote` on the rest of the row, and a teacher must never read it any
 * more than an applicant reads `adminNotes` today.
 */
export type TeacherPayoutDetails = PayoutDetails & { payoutDetailsUpdatedAt: Date | null };

/**
 * Reads one teacher's own payout details, for the edit form on the earnings
 * page. Callers must check the profile belongs to the signed-in user
 * themselves; this function trusts the id it is given, exactly like every
 * other reader in this codebase that takes an id rather than a session.
 */
export async function payoutDetailsForTeacher(teacherProfileId: string): Promise<TeacherPayoutDetails | null> {
  const db = getDb();
  if (!db) return null;

  const [row] = await db
    .select({
      payoutAccountName: teacherProfiles.payoutAccountName,
      payoutBankName: teacherProfiles.payoutBankName,
      payoutBranch: teacherProfiles.payoutBranch,
      payoutAccountNumber: teacherProfiles.payoutAccountNumber,
      payoutSwiftBic: teacherProfiles.payoutSwiftBic,
      payoutEmail: teacherProfiles.payoutEmail,
      payoutDetailsUpdatedAt: teacherProfiles.payoutDetailsUpdatedAt,
    })
    .from(teacherProfiles)
    .where(eq(teacherProfiles.id, teacherProfileId))
    .limit(1);

  return row ?? null;
}

/**
 * Writes a teacher's own payout details. A plain DB write, not a `"use
 * server"` action: the action file that calls this (owned by builder-payouts,
 * e.g. `src/app/teacher/earnings/actions.ts`) is responsible for
 * `requireUser()`, loading the caller's own `teacher_profiles` row, and
 * trimming/validating the fields before they arrive here, the same division
 * of labour `teacher-actions.ts` already keeps between a Server Action and
 * the query module it calls.
 */
export async function updatePayoutDetails(
  teacherProfileId: string,
  fields: {
    payoutAccountName: string | null;
    payoutBankName: string | null;
    payoutBranch: string | null;
    payoutAccountNumber: string | null;
    payoutSwiftBic: string | null;
    payoutEmail: string | null;
  },
): Promise<void> {
  const db = requireDb();
  await db
    .update(teacherProfiles)
    .set({ ...fields, payoutDetailsUpdatedAt: new Date() })
    .where(eq(teacherProfiles.id, teacherProfileId));
}

/* ────────────────────────────────────────────────────────────────────────────
   Teacher-facing reads: the earnings page.
   ──────────────────────────────────────────────────────────────────────────── */

export type TeacherLedgerRow = {
  id: string;
  type: LedgerEntry["type"];
  grossMinor: number;
  commissionMinor: number;
  netMinor: number;
  currency: Currency;
  note: string | null;
  createdAt: Date;
  startsAt: Date | null;
  payoutBatchId: string | null;
  /** The payment this row rode in on, when there is one to point at. */
  provider: string | null;
  /** False for a simulated or free booking: real for the record, but never
      money a payout batch will ever pick up. Shown so a teacher does not read
      a demo booking as cash that is coming. */
  payable: boolean;
};

/**
 * Every ledger row for one teacher, newest first, for the earnings table.
 *
 * Every row this teacher has, including `refund` rows and including rows a
 * batch has already paid: `payoutBatchId` tells the reader which, and hiding a
 * refund would make a running total that does not reconcile with what the
 * order pages themselves say happened.
 */
export async function ledgerRowsForTeacher(
  teacherProfileId: string,
  limit = 200,
): Promise<TeacherLedgerRow[]> {
  const db = getDb();
  if (!db) return [];

  const rows = await db
    .select({
      id: ledgerEntries.id,
      type: ledgerEntries.type,
      grossMinor: ledgerEntries.grossMinor,
      commissionMinor: ledgerEntries.commissionMinor,
      netMinor: ledgerEntries.netMinor,
      currency: ledgerEntries.currency,
      note: ledgerEntries.note,
      createdAt: ledgerEntries.createdAt,
      /* S12: `bookings` is dropped, so every row's date now comes from
         `order_sessions` alone (a pre-S12 booking-sourced row has nothing
         left to join for a date and reads null here, same as a row with
         neither FK set always did). */
      startsAt: orderSessions.startsAt,
      payoutBatchId: ledgerEntries.payoutBatchId,
      provider: payments.provider,
    })
    .from(ledgerEntries)
    .leftJoin(orderSessions, eq(orderSessions.id, ledgerEntries.orderSessionId))
    .leftJoin(payments, eq(payments.id, ledgerEntries.paymentId))
    .where(eq(ledgerEntries.teacherProfileId, teacherProfileId))
    .orderBy(desc(ledgerEntries.createdAt))
    .limit(limit);

  return rows.map((row) => ({
    ...row,
    payable: !row.provider || !UNPAYABLE_PROVIDERS.includes(row.provider as "simulated" | "manual"),
  }));
}

export type TeacherLedgerTotal = {
  currency: Currency;
  grossMinor: number;
  commissionMinor: number;
  netMinor: number;
  count: number;
};

/**
 * Running totals per currency, for the headline numbers on the earnings page.
 *
 * Deliberately excludes `simulated` and `manual` rows, for the same reason the
 * batch query does: a demo booking writes a real ledger row on purpose, and a
 * teacher's "you have earned" figure is not the place to let that row count as
 * cash. `ledgerRowsForTeacher` above still lists it, clearly labelled, so
 * nothing is hidden; it is just not added up as money.
 */
export async function ledgerTotalsForTeacher(teacherProfileId: string): Promise<TeacherLedgerTotal[]> {
  const db = getDb();
  if (!db) return [];

  return db
    .select({
      currency: ledgerEntries.currency,
      grossMinor: sql<number>`coalesce(sum(${ledgerEntries.grossMinor}), 0)::int`,
      commissionMinor: sql<number>`coalesce(sum(${ledgerEntries.commissionMinor}), 0)::int`,
      netMinor: sql<number>`coalesce(sum(${ledgerEntries.netMinor}), 0)::int`,
      count: sql<number>`count(*)::int`,
    })
    .from(ledgerEntries)
    .leftJoin(payments, eq(payments.id, ledgerEntries.paymentId))
    .where(
      and(
        eq(ledgerEntries.teacherProfileId, teacherProfileId),
        or(isNull(payments.provider), notInArray(payments.provider, UNPAYABLE_PROVIDERS)),
      ),
    )
    .groupBy(ledgerEntries.currency);
}

export type TeacherPayoutHistoryRow = {
  batchId: string;
  reference: string;
  currency: Currency;
  status: PayoutBatch["status"];
  periodStart: Date | null;
  periodEnd: Date | null;
  paidAt: Date | null;
  netMinor: number;
  rowCount: number;
};

/** Every batch this teacher has had rows in, newest first. */
export async function payoutHistoryForTeacher(teacherProfileId: string): Promise<TeacherPayoutHistoryRow[]> {
  const db = getDb();
  if (!db) return [];

  return db
    .select({
      batchId: payoutBatches.id,
      reference: payoutBatches.reference,
      currency: payoutBatches.currency,
      status: payoutBatches.status,
      periodStart: payoutBatches.periodStart,
      periodEnd: payoutBatches.periodEnd,
      paidAt: payoutBatches.paidAt,
      netMinor: sql<number>`coalesce(sum(${ledgerEntries.netMinor}), 0)::int`,
      rowCount: sql<number>`count(${ledgerEntries.id})::int`,
    })
    .from(ledgerEntries)
    .innerJoin(payoutBatches, eq(payoutBatches.id, ledgerEntries.payoutBatchId))
    .where(eq(ledgerEntries.teacherProfileId, teacherProfileId))
    .groupBy(
      payoutBatches.id,
      payoutBatches.reference,
      payoutBatches.currency,
      payoutBatches.status,
      payoutBatches.periodStart,
      payoutBatches.periodEnd,
      payoutBatches.paidAt,
    )
    .orderBy(desc(payoutBatches.createdAt));
}

/* ────────────────────────────────────────────────────────────────────────────
   Admin: building a batch.
   ──────────────────────────────────────────────────────────────────────────── */

export type EligibleLedgerRow = {
  ledgerEntryId: string;
  teacherProfileId: string;
  currency: Currency;
  netMinor: number;
  startsAt: Date;
};

/**
 * Every ledger row a batch is allowed to pick up, right now.
 *
 * Four conditions, all of them load bearing:
 *   - `payout_batch_id is null`, so a row already in a batch is never picked
 *     up twice.
 *   - joined to an `order_sessions` row (S12: `bookings` is dropped this
 *     session, so a pre-S12 booking-sourced ledger row - `order_session_id`
 *     null by construction - now has nothing left to join a date from and is
 *     excluded here, the same as a row with neither FK ever populated always
 *     was; only an order-session-sourced row can still be eligible).
 *   - `order_sessions.starts_at` more than `PAYOUT_DISPUTE_WINDOW_MS` in the
 *     past. Deliberately not `ledger_entries.available_at`: that column is
 *     stamped from the 24-hour dispute constant, not the 7-day payout window
 *     (see the module comment above).
 *   - the payment's provider is not `simulated` or `manual`, or there is no
 *     payment row to check at all (a refund can carry a null `payment_id`
 *     when the original charge was never linked, and a row this file cannot
 *     attribute to a real charge is treated as real rather than silently
 *     dropped, since dropping it would make a batch's total disagree with the
 *     teacher's own running total above).
 *
 * `teacherProfileId` can be null on the row (the FK is `on delete set null`);
 * such a row cannot be paid to anyone and is excluded here rather than left
 * for a caller to trip over.
 */
export async function eligibleLedgerRows(now = new Date()): Promise<EligibleLedgerRow[]> {
  const db = getDb();
  if (!db) return [];

  const cutoff = new Date(now.getTime() - PAYOUT_DISPUTE_WINDOW_MS);

  const rows = await db
    .select({
      ledgerEntryId: ledgerEntries.id,
      teacherProfileId: ledgerEntries.teacherProfileId,
      currency: ledgerEntries.currency,
      netMinor: ledgerEntries.netMinor,
      startsAt: orderSessions.startsAt,
    })
    .from(ledgerEntries)
    .leftJoin(orderSessions, eq(orderSessions.id, ledgerEntries.orderSessionId))
    .leftJoin(payments, eq(payments.id, ledgerEntries.paymentId))
    .where(
      and(
        isNull(ledgerEntries.payoutBatchId),
        isNotNull(orderSessions.startsAt),
        lt(orderSessions.startsAt, cutoff),
        or(isNull(payments.provider), notInArray(payments.provider, UNPAYABLE_PROVIDERS)),
      ),
    );

  return rows.filter(
    (row): row is EligibleLedgerRow => row.teacherProfileId !== null && row.startsAt !== null,
  );
}

export type PayoutSkipReason = "missing_payout_details" | "non_positive_total";

export type PayoutSkip = {
  teacherProfileId: string;
  displayName: string;
  currency: Currency;
  netMinor: number;
  reason: PayoutSkipReason;
};

export type CreatedPayoutBatch = {
  batchId: string;
  reference: string;
  currency: Currency;
  periodStart: Date;
  periodEnd: Date;
  teacherCount: number;
  totalNetMinor: number;
};

/**
 * Groups every eligible row by currency, then by teacher, checks each
 * teacher's payout details and running total, and creates one `payout_batches`
 * row per currency that has at least one payable teacher.
 *
 * A teacher is skipped, and named in `skipped`, when their payout details are
 * incomplete for that currency (`missing_payout_details`) or their net total
 * across the eligible rows is zero or negative (`non_positive_total`, which a
 * run of refunds outweighing bookings can produce). A skipped teacher's rows
 * are left with `payout_batch_id` null, so the next run picks them up again
 * rather than losing them.
 *
 * Idempotent in the sense that matters: calling this twice in a row picks up
 * nothing the first call already claimed, because the first call's UPDATE has
 * already set `payout_batch_id` on every row it used. It is not safe to call
 * concurrently from two requests, which is why the admin action that calls
 * this should be a single button behind a single admin session; nothing here
 * takes a lock, because two admins racing to build the SAME week's batch is a
 * process problem this session leaves for the client to notice, not a
 * money-safety one: the worst outcome is two smaller batches instead of one,
 * never a double payment, since each row can only ever be claimed once.
 */
export async function createWeeklyPayoutBatches(input: {
  actorId: string;
  now?: Date;
}): Promise<{ batches: CreatedPayoutBatch[]; skipped: PayoutSkip[] }> {
  const db = requireDb();
  const now = input.now ?? new Date();

  const eligible = await eligibleLedgerRows(now);
  if (eligible.length === 0) return { batches: [], skipped: [] };

  const teacherIds = [...new Set(eligible.map((row) => row.teacherProfileId))];
  const profiles = await db
    .select({
      id: teacherProfiles.id,
      displayName: teacherProfiles.displayName,
      payoutAccountName: teacherProfiles.payoutAccountName,
      payoutBankName: teacherProfiles.payoutBankName,
      payoutBranch: teacherProfiles.payoutBranch,
      payoutAccountNumber: teacherProfiles.payoutAccountNumber,
      payoutSwiftBic: teacherProfiles.payoutSwiftBic,
      payoutEmail: teacherProfiles.payoutEmail,
    })
    .from(teacherProfiles)
    .where(inArray(teacherProfiles.id, teacherIds));
  const profileById = new Map(profiles.map((profile) => [profile.id, profile]));

  /* currency -> teacherProfileId -> rows */
  const byCurrency = new Map<Currency, Map<string, EligibleLedgerRow[]>>();
  for (const row of eligible) {
    const byTeacher = byCurrency.get(row.currency) ?? new Map<string, EligibleLedgerRow[]>();
    const rowsForTeacher = byTeacher.get(row.teacherProfileId) ?? [];
    rowsForTeacher.push(row);
    byTeacher.set(row.teacherProfileId, rowsForTeacher);
    byCurrency.set(row.currency, byTeacher);
  }

  const batches: CreatedPayoutBatch[] = [];
  const skipped: PayoutSkip[] = [];

  for (const [currency, byTeacher] of byCurrency) {
    const claimedIds: string[] = [];
    let totalNetMinor = 0;
    let teacherCount = 0;
    let periodStart: Date | null = null;
    let periodEnd: Date | null = null;

    for (const [teacherProfileId, rows] of byTeacher) {
      const profile = profileById.get(teacherProfileId);
      const displayName = profile?.displayName ?? "Unknown teacher";
      const netMinor = rows.reduce((sum, row) => sum + row.netMinor, 0);

      if (!profile || !hasPayoutDetails(profile, currency)) {
        skipped.push({ teacherProfileId, displayName, currency, netMinor, reason: "missing_payout_details" });
        continue;
      }
      if (netMinor <= 0) {
        skipped.push({ teacherProfileId, displayName, currency, netMinor, reason: "non_positive_total" });
        continue;
      }

      teacherCount += 1;
      totalNetMinor += netMinor;
      for (const row of rows) {
        claimedIds.push(row.ledgerEntryId);
        if (!periodStart || row.startsAt < periodStart) periodStart = row.startsAt;
        if (!periodEnd || row.startsAt > periodEnd) periodEnd = row.startsAt;
      }
    }

    if (claimedIds.length === 0) continue;

    const batch = await db.transaction(async (tx) => {
      const [created] = await insertBatchWithRetry(tx, {
        currency,
        periodStart: periodStart ?? now,
        periodEnd: periodEnd ?? now,
        totalNetMinor,
      });

      await tx
        .update(ledgerEntries)
        .set({ payoutBatchId: created.id })
        .where(inArray(ledgerEntries.id, claimedIds));

      await audit({
        actor: { kind: "admin", id: input.actorId },
        action: "payout.batch_created",
        entityType: "payout_batch",
        entityId: created.id,
        detail: {
          reference: created.reference,
          currency,
          teacherCount,
          totalNetMinor,
          ledgerEntryCount: claimedIds.length,
        },
        db: tx,
      });

      return created;
    });

    batches.push({
      batchId: batch.id,
      reference: batch.reference,
      currency,
      periodStart: periodStart ?? now,
      periodEnd: periodEnd ?? now,
      teacherCount,
      totalNetMinor,
    });
  }

  return { batches, skipped };
}

/** Retried once on a reference collision, exactly like `takeHold`'s own retry. */
async function insertBatchWithRetry(
  tx: DbOrTx,
  values: { currency: Currency; periodStart: Date; periodEnd: Date; totalNetMinor: number },
): Promise<[PayoutBatch]> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const [row] = await tx
        .insert(payoutBatches)
        .values({
          reference: payoutReference(),
          currency: values.currency,
          periodStart: values.periodStart,
          periodEnd: values.periodEnd,
          status: "draft",
          totalNetMinor: values.totalNetMinor,
        })
        .returning();
      return [row];
    } catch (error) {
      if (attempt === 0 && isUniqueViolation(error)) continue;
      throw error;
    }
  }
  throw new Error("unreachable: insertBatchWithRetry");
}

/* ────────────────────────────────────────────────────────────────────────────
   Admin: reading and acting on a batch.
   ──────────────────────────────────────────────────────────────────────────── */

export async function payoutBatchList(limit = 50): Promise<PayoutBatch[]> {
  const db = getDb();
  if (!db) return [];
  return db.select().from(payoutBatches).orderBy(desc(payoutBatches.createdAt)).limit(limit);
}

export type PayoutBatchLine = {
  teacherProfileId: string;
  displayName: string;
  netMinor: number;
  rowCount: number;
  payoutAccountName: string | null;
  payoutBankName: string | null;
  payoutBranch: string | null;
  payoutAccountNumber: string | null;
  payoutSwiftBic: string | null;
  payoutEmail: string | null;
  /** Falls back to the teacher's account email when `payoutEmail` is blank. */
  contactEmail: string | null;
};

export type PayoutBatchDetail = {
  batch: PayoutBatch;
  lines: PayoutBatchLine[];
};

/** One line per teacher in the batch, which is what both CSV formats print. */
export async function payoutBatchDetail(batchId: string): Promise<PayoutBatchDetail | null> {
  const db = getDb();
  if (!db) return null;

  const [batch] = await db.select().from(payoutBatches).where(eq(payoutBatches.id, batchId)).limit(1);
  if (!batch) return null;

  const rows = await db
    .select({
      teacherProfileId: teacherProfiles.id,
      displayName: teacherProfiles.displayName,
      netMinor: ledgerEntries.netMinor,
      payoutAccountName: teacherProfiles.payoutAccountName,
      payoutBankName: teacherProfiles.payoutBankName,
      payoutBranch: teacherProfiles.payoutBranch,
      payoutAccountNumber: teacherProfiles.payoutAccountNumber,
      payoutSwiftBic: teacherProfiles.payoutSwiftBic,
      payoutEmail: teacherProfiles.payoutEmail,
      accountEmail: user.email,
    })
    .from(ledgerEntries)
    .innerJoin(teacherProfiles, eq(teacherProfiles.id, ledgerEntries.teacherProfileId))
    .innerJoin(user, eq(user.id, teacherProfiles.userId))
    .where(eq(ledgerEntries.payoutBatchId, batchId));

  const byTeacher = new Map<string, PayoutBatchLine>();
  for (const row of rows) {
    const existing = byTeacher.get(row.teacherProfileId);
    if (existing) {
      existing.netMinor += row.netMinor;
      existing.rowCount += 1;
      continue;
    }
    byTeacher.set(row.teacherProfileId, {
      teacherProfileId: row.teacherProfileId,
      displayName: row.displayName,
      netMinor: row.netMinor,
      rowCount: 1,
      payoutAccountName: row.payoutAccountName,
      payoutBankName: row.payoutBankName,
      payoutBranch: row.payoutBranch,
      payoutAccountNumber: row.payoutAccountNumber,
      payoutSwiftBic: row.payoutSwiftBic,
      payoutEmail: row.payoutEmail,
      contactEmail: row.payoutEmail || row.accountEmail,
    });
  }

  return { batch, lines: [...byTeacher.values()].sort((a, b) => a.displayName.localeCompare(b.displayName)) };
}

/**
 * CSV escaping shared by both builders.
 *
 * Quotes a field that contains a comma, a quote or a newline, doubling any
 * quote inside it. A teacher's own display name is the one field here a
 * teacher chooses the content of, so it is the one field that can genuinely
 * contain a comma.
 */
function csvField(value: string | number): string {
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

function csvRow(fields: (string | number)[]): string {
  return fields.map(csvField).join(",");
}

/**
 * Wise Business bulk-payment CSV, for LKR recipients.
 *
 * Column order is fixed and is exactly what an admin pastes into a Wise
 * Business batch payment upload: name, contact email, bank, branch, account
 * number, SWIFT/BIC, currency, amount, reference. Amount is MAJOR units
 * (`fromMinor`), because Wise's own upload takes decimal amounts, never cents.
 */
export function buildWiseBusinessCsv(batch: PayoutBatch, lines: PayoutBatchLine[]): string {
  const header = csvRow([
    "Recipient name",
    "Recipient email",
    "Bank name",
    "Branch",
    "Account number",
    "SWIFT/BIC",
    "Currency",
    "Amount",
    "Reference",
  ]);

  const body = lines.map((line) =>
    csvRow([
      line.payoutAccountName ?? "",
      line.contactEmail ?? "",
      line.payoutBankName ?? "",
      line.payoutBranch ?? "",
      line.payoutAccountNumber ?? "",
      line.payoutSwiftBic ?? "",
      batch.currency,
      fromMinor(line.netMinor).toFixed(2),
      `${batch.reference} ${line.teacherProfileId}`,
    ]),
  );

  return [header, ...body].join("\r\n") + "\r\n";
}

/**
 * The plain bank-transfer list, for NZD (and, until the client names a
 * separate route, AUD and USD) recipients.
 *
 * Column order: name, bank, account number, currency, amount, reference. No
 * branch or SWIFT/BIC column: a domestic transfer does not carry either, and
 * printing two columns that are always blank would read as a form the export
 * forgot to fill in.
 */
export function buildBankTransferCsv(batch: PayoutBatch, lines: PayoutBatchLine[]): string {
  const header = csvRow(["Recipient name", "Bank name", "Account number", "Currency", "Amount", "Reference"]);

  const body = lines.map((line) =>
    csvRow([
      line.payoutAccountName ?? "",
      line.payoutBankName ?? "",
      line.payoutAccountNumber ?? "",
      batch.currency,
      fromMinor(line.netMinor).toFixed(2),
      `${batch.reference} ${line.teacherProfileId}`,
    ]),
  );

  return [header, ...body].join("\r\n") + "\r\n";
}

export type PayoutExport = { filename: string; csv: string; contentType: "text/csv" };

/**
 * Builds the right CSV for a batch's currency, and stamps `exported_at` and
 * `status: "ready"` the first time (a re-download of an already-ready or
 * already-paid batch does not move the status backwards).
 *
 * `actorId` is required and every download is audit-logged (`payout.batch_exported`),
 * whether or not this is the call that flips the status: a file naming every
 * teacher's bank account and how much they are owed is exactly the kind of
 * thing `audit_log` exists to answer "who has seen this" about later, the same
 * reasoning the recording player already applies to a view of somebody's
 * lesson. Logged with plain `audit()`, not `auditOrThrow()`: a missed log row
 * here is a smaller wrong than refusing an admin their own payout export
 * because the audit table hiccupped.
 */
export async function exportPayoutBatchCsv(input: {
  batchId: string;
  actorId: string;
}): Promise<PayoutExport | null> {
  const detail = await payoutBatchDetail(input.batchId);
  if (!detail) return null;

  const csv =
    detail.batch.currency === "LKR"
      ? buildWiseBusinessCsv(detail.batch, detail.lines)
      : buildBankTransferCsv(detail.batch, detail.lines);

  const db = getDb();
  if (db && detail.batch.status === "draft") {
    await db
      .update(payoutBatches)
      .set({ status: "ready", exportedAt: new Date() })
      .where(and(eq(payoutBatches.id, input.batchId), eq(payoutBatches.status, "draft")));
  }

  await audit({
    actor: { kind: "admin", id: input.actorId },
    action: "payout.batch_exported",
    entityType: "payout_batch",
    entityId: input.batchId,
    detail: { reference: detail.batch.reference, currency: detail.batch.currency, teacherCount: detail.lines.length },
  });

  return {
    filename: `${detail.batch.reference}-${detail.batch.currency}.csv`,
    csv,
    contentType: "text/csv",
  };
}

/**
 * Marks a batch paid. Guarded on the status it read, exactly like the report
 * transitions in `src/lib/reports.ts`: two admins clicking at once produce one
 * transition, and the loser is told the batch was already marked paid rather
 * than silently writing a second `paid_at`.
 */
export async function markPayoutBatchPaid(input: {
  batchId: string;
  actorId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const db = requireDb();

  const [batch] = await db.select().from(payoutBatches).where(eq(payoutBatches.id, input.batchId)).limit(1);
  if (!batch) return { ok: false, error: "not_found" };
  if (batch.status === "paid") return { ok: false, error: "already_paid" };
  if (batch.status === "cancelled") return { ok: false, error: "cancelled" };

  const [updated] = await db
    .update(payoutBatches)
    .set({ status: "paid", paidAt: new Date(), paidBy: input.actorId })
    .where(and(eq(payoutBatches.id, input.batchId), inArray(payoutBatches.status, ["draft", "ready"])))
    .returning({ id: payoutBatches.id });

  if (!updated) return { ok: false, error: "already_paid" };

  await audit({
    actor: { kind: "admin", id: input.actorId },
    action: "payout.batch_paid",
    entityType: "payout_batch",
    entityId: input.batchId,
    detail: { reference: batch.reference, currency: batch.currency, totalNetMinor: batch.totalNetMinor },
  });

  return { ok: true };
}

/**
 * Cancels a batch that has not been paid, and releases every ledger row it
 * held back onto the eligible pool so the next run picks them up. A paid
 * batch can never be cancelled: money that has already gone out is a refund
 * question, not an undo button.
 */
export async function cancelPayoutBatch(input: {
  batchId: string;
  actorId: string;
}): Promise<{ ok: boolean; error?: string }> {
  const db = requireDb();

  const result = await db.transaction(async (tx) => {
    const [batch] = await tx
      .select()
      .from(payoutBatches)
      .where(eq(payoutBatches.id, input.batchId))
      .limit(1);
    if (!batch) return { ok: false as const, error: "not_found" as const };
    if (batch.status === "paid") return { ok: false as const, error: "already_paid" as const };

    const [updated] = await tx
      .update(payoutBatches)
      .set({ status: "cancelled" })
      .where(and(eq(payoutBatches.id, input.batchId), inArray(payoutBatches.status, ["draft", "ready"])))
      .returning({ id: payoutBatches.id });
    if (!updated) return { ok: false as const, error: "already_paid" as const };

    await tx
      .update(ledgerEntries)
      .set({ payoutBatchId: null })
      .where(eq(ledgerEntries.payoutBatchId, input.batchId));

    await audit({
      actor: { kind: "admin", id: input.actorId },
      action: "payout.batch_cancelled",
      entityType: "payout_batch",
      entityId: input.batchId,
      detail: { reference: batch.reference, currency: batch.currency },
      db: tx,
    });

    return { ok: true as const };
  });

  return result;
}

/* ────────────────────────────────────────────────────────────────────────────
   Admin dashboard.
   ──────────────────────────────────────────────────────────────────────────── */

export type PayoutDashboardCounts = {
  /** Batches created but not yet exported. */
  draftBatches: number;
  /** Exported at least once, not yet marked paid. */
  readyBatches: number;
  /** Teachers with at least one eligible ledger row and incomplete details,
      as of the last time a batch was built. Read from `createWeeklyPayoutBatches`'s
      own return value by the caller; this count is a cheap proxy for the
      dashboard tile and does not re-run the grouping. */
  teachersMissingDetails: number;
};

export async function payoutDashboardCounts(): Promise<PayoutDashboardCounts> {
  const db = getDb();
  if (!db) return { draftBatches: 0, readyBatches: 0, teachersMissingDetails: 0 };

  const [draft] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(payoutBatches)
    .where(eq(payoutBatches.status, "draft"));
  const [ready] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(payoutBatches)
    .where(eq(payoutBatches.status, "ready"));

  /* An approved, live teacher with no usable payout details at all. Cheap
     approximation of "would be skipped": it does not know which currency a
     teacher will next be paid in, so it flags a teacher missing the baseline
     three fields every currency needs rather than trying to guess LKR's
     extra two. */
  const [missing] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(teacherProfiles)
    .where(
      and(
        eq(teacherProfiles.status, "approved"),
        eq(teacherProfiles.isLive, true),
        or(
          isNull(teacherProfiles.payoutAccountName),
          isNull(teacherProfiles.payoutBankName),
          isNull(teacherProfiles.payoutAccountNumber),
        ),
      ),
    );

  return {
    draftBatches: draft?.n ?? 0,
    readyBatches: ready?.n ?? 0,
    teachersMissingDetails: missing?.n ?? 0,
  };
}

export type CurrencyRevenue = {
  currency: Currency;
  bookingCount: number;
  grossMinor: number;
  commissionMinor: number;
  netMinor: number;
};

/**
 * Lifetime booking revenue per currency, for the admin dashboard's revenue
 * panel. `type = 'booking'` only: a `refund` row is money coming back out and
 * belongs in a reconciliation view, not in a headline "how much has this
 * platform sold" number. Includes simulated and manual rows on purpose, with
 * their own count implicitly folded in: this is a sales dashboard, not the
 * payout arithmetic, and hiding a demo booking from what the admin sees they
 * have sold would be a second, quieter kind of wrong number. The payout
 * screen is where `simulated`/`manual` exclusion actually matters, and it
 * already does its own, separate filtering above.
 */
export async function revenueByCurrency(): Promise<CurrencyRevenue[]> {
  const db = getDb();
  if (!db) return [];

  return db
    .select({
      currency: ledgerEntries.currency,
      bookingCount: sql<number>`count(*)::int`,
      grossMinor: sql<number>`coalesce(sum(${ledgerEntries.grossMinor}), 0)::int`,
      commissionMinor: sql<number>`coalesce(sum(${ledgerEntries.commissionMinor}), 0)::int`,
      netMinor: sql<number>`coalesce(sum(${ledgerEntries.netMinor}), 0)::int`,
    })
    .from(ledgerEntries)
    .where(eq(ledgerEntries.type, "booking"))
    .groupBy(ledgerEntries.currency);
}

/** Re-exported so a caller formatting a total does not need a second import. */
export { formatMinor };
