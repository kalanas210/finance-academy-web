/**
 * The whole marketplace schema, in one file.
 *
 * S1 lands every table the seven-session plan needs, even the ones no UI
 * touches yet. Migrations are cheap to write and expensive to retrofit once
 * rows exist, so the shape is settled up front and later sessions only add
 * columns they discover they need.
 *
 * Conventions
 * - JS property names are camelCase, database columns are snake_case. Better
 *   Auth's Drizzle adapter looks columns up by the JS property name only, so
 *   the two never have to match.
 * - Every instant is `timestamptz` (`withTimezone: true`). The app spans
 *   Pacific/Auckland, Australia/Sydney and Asia/Colombo; a naive timestamp
 *   would be a bug waiting for daylight saving.
 * - Money splits by purpose. Gig prices are MAJOR units (`numeric(12,2)`,
 *   read back as a number) because a teacher types "45.00" and four separate
 *   currencies are stored side by side with no conversion. Anything a payment
 *   provider reconciles against, payments and ledger rows, is MINOR units
 *   (integer cents) because that is what Stripe and PayHere settle in.
 * - Ids are uuid v4 for our own tables, and `text` for the four Better Auth
 *   tables, which mint their own 32-character ids.
 *
 * Naming note for later sessions: the build playbook calls the lesson table
 * `sessions`. Better Auth already owns a table called `session` for auth
 * sessions, and two tables one letter apart is a trap, so the lesson table is
 * `lesson_sessions` and its attendance table is `lesson_session_participants`.
 */

import { sql } from "drizzle-orm";
import {
  AnyPgColumn,
  boolean,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/* An instant, always with a zone. Used for every timestamp in this file. */
const ts = (name: string) => timestamp(name, { mode: "date", withTimezone: true });

/* Created/updated pair, repeated on nearly every table. */
const stamps = {
  createdAt: ts("created_at").notNull().defaultNow(),
  updatedAt: ts("updated_at")
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
};

/* A teacher-set price. Major units, two decimals, never FX-converted. */
const price = (name: string) => numeric(name, { precision: 12, scale: 2, mode: "number" });

/* ────────────────────────────────────────────────────────────────────────────
   Enums
   ──────────────────────────────────────────────────────────────────────────── */

export const regionEnum = pgEnum("region", ["nz", "au", "lk", "global"]);
export const currencyEnum = pgEnum("currency", ["LKR", "NZD", "AUD", "USD"]);

/** `restricted` is the 13-15 account waiting on a parent to approve consent. */
export const userStatusEnum = pgEnum("user_status", ["active", "restricted", "suspended"]);

export const consentKindEnum = pgEnum("consent_kind", ["parental", "self"]);
export const consentStatusEnum = pgEnum("consent_status", [
  "pending",
  "approved",
  "declined",
  "expired",
]);

export const teacherStatusEnum = pgEnum("teacher_status", [
  "draft",
  "submitted",
  "under_review",
  "needs_info",
  "approved",
  "rejected",
]);

export const teacherDocumentKindEnum = pgEnum("teacher_document_kind", [
  "identity",
  "selfie",
  "qualification",
  "police_vet",
  "teaching_council_cert",
  "wwcc",
  "police_clearance",
  "child_safety_declaration",
]);

export const documentReviewStatusEnum = pgEnum("document_review_status", [
  "pending",
  "accepted",
  "rejected",
]);

export const gigTypeEnum = pgEnum("gig_type", ["one_on_one", "group"]);
export const gigStatusEnum = pgEnum("gig_status", ["draft", "live", "paused", "removed"]);

export const availabilityExceptionKindEnum = pgEnum("availability_exception_kind", [
  "block",
  "override",
]);

export const bookingStatusEnum = pgEnum("booking_status", [
  "pending",
  "confirmed",
  "cancelled",
  "completed",
  "no_show",
  "refunded",
]);

/* A slot reservation's life. `pending` until it expires or is paid for,
   `consumed` once a booking exists behind it, `released` once cancelled. A row
   in any of the first two live states means the teacher is not free then. */
export const bookingHoldStatusEnum = pgEnum("booking_hold_status", [
  "pending",
  "consumed",
  "released",
]);

export const lessonSessionStatusEnum = pgEnum("lesson_session_status", [
  "scheduled",
  "live",
  "completed",
  "cancelled",
]);

export const participantRoleEnum = pgEnum("participant_role", ["student", "teacher", "admin"]);

export const paymentProviderEnum = pgEnum("payment_provider", [
  "payhere",
  "stripe",
  "paypal",
  "manual",
  "simulated",
]);

export const paymentStatusEnum = pgEnum("payment_status", [
  "pending",
  "paid",
  "failed",
  "refunded",
  "partially_refunded",
  "cancelled",
]);

export const conversationSourceEnum = pgEnum("conversation_source", [
  "booking",
  "custom_request",
  "order",
]);

export const customRequestStatusEnum = pgEnum("custom_request_status", [
  "open",
  "offered",
  "accepted",
  "declined",
  "expired",
  "withdrawn",
]);

export const offerStatusEnum = pgEnum("offer_status", [
  "sent",
  "accepted",
  "declined",
  "expired",
  "withdrawn",
]);

export const ledgerEntryTypeEnum = pgEnum("ledger_entry_type", [
  "booking",
  "refund",
  "adjustment",
]);

export const payoutBatchStatusEnum = pgEnum("payout_batch_status", [
  "draft",
  "ready",
  "paid",
  "cancelled",
]);

export const reportTargetEnum = pgEnum("report_target", ["message", "lesson", "profile", "gig"]);

/** The HDCA workflow: acknowledge, notify the author, wait, then decide. */
export const reportStateEnum = pgEnum("report_state", [
  "received",
  "author_notified",
  "awaiting_response",
  "takedown",
  "kept",
  "dismissed",
]);

export const orderPaymentMethodEnum = pgEnum("order_payment_method", ["stripe", "bank_transfer"]);

export const orderStatusEnum = pgEnum("order_status", [
  "pending_payment",
  "pending_slip_review",
  "paid",
  "slip_rejected",
  "cancelled",
  "refunded",
]);

export const slipReviewStatusEnum = pgEnum("slip_review_status", ["pending", "approved", "rejected"]);

export const orderSessionStatusEnum = pgEnum("order_session_status", [
  "held",
  "booked",
  "completed",
  "cancelled",
]);

/* ────────────────────────────────────────────────────────────────────────────
   Better Auth core tables

   Shapes are dictated by better-auth 1.7's own table definitions. Do not
   rename the JS properties: the Drizzle adapter reads them by name. `issuer`
   and the compound unique on (issuer, account_id) are 1.7-specific, and
   sign-up fails without them.

   The extra Lemon Learning columns on `user` are declared to Better Auth as
   `additionalFields` in src/lib/auth.ts. They live on the same row so the age
   gate and role checks need no join.
   ──────────────────────────────────────────────────────────────────────────── */

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),

  /** ISO date, no zone. Age is computed from it, never stored. */
  dateOfBirth: date("date_of_birth", { mode: "string" }),

  region: regionEnum("region").notNull().default("global"),
  timezone: text("timezone"),

  /* One account can hold several roles. Everyone starts as a student. */
  isStudent: boolean("is_student").notNull().default(true),
  isTeacher: boolean("is_teacher").notNull().default(false),
  isAdmin: boolean("is_admin").notNull().default(false),

  status: userStatusEnum("status").notNull().default("active"),
  suspendedAt: ts("suspended_at"),
  suspendedReason: text("suspended_reason"),

  /* Parent contact is captured for every under-18 account, whether or not the
     parent has to approve anything (16-17 self-consent still records it). */
  parentName: text("parent_name"),
  parentEmail: text("parent_email"),

  /* A mirror of the current row in `consents`, kept in step inside the same
     transaction. The consents table is the source of truth; this column
     exists so the booking, chat and lesson gates cost one column read. */
  consentStatus: consentStatusEnum("consent_status"),

  ...stamps,
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: ts("expires_at").notNull(),
    token: text("token").notNull().unique(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    ...stamps,
  },
  (t) => [index("session_user_id_idx").on(t.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    issuer: text("issuer").notNull(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: ts("access_token_expires_at"),
    refreshTokenExpiresAt: ts("refresh_token_expires_at"),
    scope: text("scope"),
    /** Email/password hash. Only ever set on the `credential` provider row. */
    password: text("password"),
    ...stamps,
  },
  (t) => [
    uniqueIndex("account_issuer_account_id_uidx").on(t.issuer, t.accountId),
    index("account_user_id_idx").on(t.userId),
  ],
);

/** Short-lived token store: email verification, password reset, OAuth state. */
export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: ts("expires_at").notNull(),
    ...stamps,
  },
  (t) => [index("verification_identifier_idx").on(t.identifier)],
);

/* ────────────────────────────────────────────────────────────────────────────
   Consent

   Under 13 is refused at signup and never reaches this table. 13-15 gets a
   `parental` row that starts `pending` and only an emailed token can approve.
   16-17 gets a `self` row, already approved, with the parent contact recorded
   alongside it. 18+ gets a `self` row too, so the audit trail is uniform.
   ──────────────────────────────────────────────────────────────────────────── */

export const consents = pgTable(
  "consents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: consentKindEnum("kind").notNull(),
    status: consentStatusEnum("status").notNull().default("pending"),

    parentName: text("parent_name"),
    parentEmail: text("parent_email"),

    /** Null for self-consent; the emailed link carries this for parental. */
    token: text("token").unique(),

    /** What was agreed to: the account, data collection, lesson recording. */
    scope: jsonb("scope").$type<string[]>().notNull().default([]),

    requestedAt: ts("requested_at").notNull().defaultNow(),
    respondedAt: ts("responded_at"),
    expiresAt: ts("expires_at"),
    remindedAt: ts("reminded_at"),

    /* Who clicked approve, for the audit trail. */
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),

    ...stamps,
  },
  (t) => [
    index("consents_user_id_idx").on(t.userId),
    index("consents_status_idx").on(t.status),
  ],
);

/* ────────────────────────────────────────────────────────────────────────────
   Teachers
   ──────────────────────────────────────────────────────────────────────────── */

export const teacherProfiles = pgTable(
  "teacher_profiles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .unique()
      .references(() => user.id, { onDelete: "cascade" }),

    slug: text("slug").notNull().unique(),
    displayName: text("display_name").notNull(),
    headline: text("headline"),
    bio: text("bio"),

    /** Public asset. Never the private teacher-documents area. */
    photoPath: text("photo_path"),
    introVideoUrl: text("intro_video_url"),

    subjects: jsonb("subjects").$type<string[]>().notNull().default([]),
    curricula: jsonb("curricula").$type<string[]>().notNull().default([]),
    languages: jsonb("languages").$type<string[]>().notNull().default([]),

    /** ISO 3166-1 alpha-2. Decides which safety document is required. */
    country: text("country"),
    timezone: text("timezone").notNull().default("Pacific/Auckland"),

    /* How this teacher wants their calendar offered. These are columns rather
       than constants because a teacher who needs two days' notice, or who will
       only take bookings three weeks out, otherwise has no way to say so and
       the availability editor would be lying to them. The defaults are exactly
       the legacy single-tutor constants, so a teacher who never opens the
       settings gets the behaviour the site has always had. */
    /** Notice this teacher needs before a lesson may start. */
    minNoticeHours: integer("min_notice_hours").notNull().default(12),
    /** How far ahead students may book with this teacher. */
    bookingHorizonDays: integer("booking_horizon_days").notNull().default(60),
    /** Gap between one candidate start and the next. */
    slotStepMinutes: integer("slot_step_minutes").notNull().default(30),

    status: teacherStatusEnum("status").notNull().default("draft"),
    /** Approval flips this. Public pages show approved AND live only. */
    isLive: boolean("is_live").notNull().default(false),
    /** Seeded launch content, deletable from /admin. */
    isMock: boolean("is_mock").notNull().default(false),

    /* Two notes, deliberately. `adminNotes` is the reviewers' own scratchpad
       and the applicant never sees it. `reviewNote` is what the admin writes
       TO the applicant when asking for more, or explaining a rejection, and
       it is shown on their application page. */
    adminNotes: text("admin_notes"),
    reviewNote: text("review_note"),

    /* Accepted in the wizard rather than uploaded. The teacher agreement
       covers lesson recording, which is the consent the child-safety story
       depends on, so both are stamped rather than stored as booleans. */
    agreementAcceptedAt: ts("agreement_accepted_at"),
    childSafetyDeclaredAt: ts("child_safety_declared_at"),

    /** Furthest wizard step reached, so a draft resumes where it stopped. */
    draftStep: integer("draft_step").notNull().default(0),

    submittedAt: ts("submitted_at"),
    verifiedAt: ts("verified_at"),
    verifiedBy: text("verified_by").references(() => user.id, { onDelete: "set null" }),

    /* S7 payouts. One shared set of columns for both payout routes rather than
       an LKR block and a separate NZ block, because the two are the same four
       facts (whose name, which bank, which branch, which account) with the
       Sri Lankan route needing two more (a SWIFT/BIC for a cross-border Wise
       transfer, and a contact email Wise's own batch template asks for) that
       simply stay null for a teacher paid by ordinary NZ bank transfer. All
       nullable: a teacher may not have filled them in yet, approval does not
       depend on them, and `hasPayoutDetails` in `src/lib/payouts.ts` is the
       one place that decides whether what is here is enough to pay a batch
       row, per currency. Never selected by `profileForUser`, the same rule
       `adminNotes` follows: this is a bank account number, not a field a
       client component should ever receive. */
    payoutAccountName: text("payout_account_name"),
    payoutBankName: text("payout_bank_name"),
    payoutBranch: text("payout_branch"),
    payoutAccountNumber: text("payout_account_number"),
    /** LKR/Wise cross-border transfers only. Null for an NZ bank transfer. */
    payoutSwiftBic: text("payout_swift_bic"),
    /** Wise's own batch template wants a contact email per recipient. */
    payoutEmail: text("payout_email"),
    /** Admin-visible caveat, e.g. "account closes end of term". Never shown
        to anyone but an admin, exactly like `adminNotes` above. */
    payoutNotes: text("payout_notes"),
    payoutDetailsUpdatedAt: ts("payout_details_updated_at"),

    ...stamps,
  },
  (t) => [
    index("teacher_profiles_status_idx").on(t.status),
    index("teacher_profiles_is_live_idx").on(t.isLive),
  ],
);

/**
 * The application's paper trail.
 *
 * One row per status change, never updated. The admin panel renders it as a
 * timeline, and it is what lets a rejected applicant reapply without losing
 * the history of why they were rejected the first time.
 *
 * The current status still lives on teacher_profiles: a teacher has exactly
 * one profile, and approval is "flip this profile live" rather than "create
 * something new", so a second table holding a second copy of the status would
 * be two sources of truth for one fact.
 */
export const teacherApplicationEvents = pgTable(
  "teacher_application_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teacherProfileId: uuid("teacher_profile_id")
      .notNull()
      .references(() => teacherProfiles.id, { onDelete: "cascade" }),

    /** Null on the first event, where there is nothing to move from. */
    fromStatus: teacherStatusEnum("from_status"),
    toStatus: teacherStatusEnum("to_status").notNull(),

    /** What the admin said, if anything. Visible to the applicant. */
    note: text("note"),
    /** Null when the applicant themselves caused it, by submitting. */
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),

    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("teacher_application_events_profile_idx").on(t.teacherProfileId, t.createdAt)],
);

export const teacherDocuments = pgTable(
  "teacher_documents",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teacherProfileId: uuid("teacher_profile_id")
      .notNull()
      .references(() => teacherProfiles.id, { onDelete: "cascade" }),

    kind: teacherDocumentKindEnum("kind").notNull(),

    /** Path inside the private storage adapter, never a public URL. */
    storagePath: text("storage_path").notNull(),
    originalFilename: text("original_filename"),
    contentType: text("content_type"),
    byteSize: integer("byte_size"),

    issuedAt: date("issued_at", { mode: "string" }),
    /** Tracked so /admin can chase renewals before a check lapses. */
    expiresAt: date("expires_at", { mode: "string" }),

    reviewStatus: documentReviewStatusEnum("review_status").notNull().default("pending"),
    reviewNotes: text("review_notes"),
    reviewedBy: text("reviewed_by").references(() => user.id, { onDelete: "set null" }),
    reviewedAt: ts("reviewed_at"),

    ...stamps,
  },
  (t) => [
    /* One document per kind, enforced by the database rather than by a
       read-then-write in the upload route. Two uploads racing each other
       would otherwise leave a reviewer with two identity documents and no
       way to tell which is current. */
    uniqueIndex("teacher_documents_profile_kind_uidx").on(t.teacherProfileId, t.kind),
    index("teacher_documents_expires_at_idx").on(t.expiresAt),
  ],
);

/* ────────────────────────────────────────────────────────────────────────────
   Gigs

   Four prices, set by the teacher, one per currency. There is deliberately no
   base price and no conversion rate: the gig editor shows FX hints, but what
   a student pays is always the number the teacher typed for that currency.
   ──────────────────────────────────────────────────────────────────────────── */

export const gigs = pgTable(
  "gigs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teacherProfileId: uuid("teacher_profile_id")
      .notNull()
      .references(() => teacherProfiles.id, { onDelete: "cascade" }),

    slug: text("slug").notNull(),
    title: text("title").notNull(),
    description: text("description"),
    subject: text("subject").notNull(),
    curricula: jsonb("curricula").$type<string[]>().notNull().default([]),

    durationMinutes: integer("duration_minutes").notNull().default(60),
    type: gigTypeEnum("type").notNull().default("one_on_one"),
    /** Group gigs only. Null on one-to-one. */
    seatCapacity: integer("seat_capacity"),

    priceLkr: price("price_lkr").notNull().default(0),
    priceNzd: price("price_nzd").notNull().default(0),
    priceAud: price("price_aud").notNull().default(0),
    priceUsd: price("price_usd").notNull().default(0),

    status: gigStatusEnum("status").notNull().default("draft"),
    isMock: boolean("is_mock").notNull().default(false),

    ...stamps,
  },
  (t) => [
    uniqueIndex("gigs_teacher_slug_uidx").on(t.teacherProfileId, t.slug),
    index("gigs_status_idx").on(t.status),
    index("gigs_subject_idx").on(t.subject),
  ],
);

/* ────────────────────────────────────────────────────────────────────────────
   Availability

   Minutes from local midnight rather than a time column: it survives daylight
   saving cleanly, and a window that crosses midnight is just an end past 1440.
   ──────────────────────────────────────────────────────────────────────────── */

export const availabilityRules = pgTable(
  "availability_rules",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teacherProfileId: uuid("teacher_profile_id")
      .notNull()
      .references(() => teacherProfiles.id, { onDelete: "cascade" }),

    /** 0 is Sunday, matching JavaScript's getDay(). */
    weekday: integer("weekday").notNull(),
    startMinute: integer("start_minute").notNull(),
    endMinute: integer("end_minute").notNull(),
    /** The teacher's zone at the time the rule was written. */
    timezone: text("timezone").notNull(),
    isActive: boolean("is_active").notNull().default(true),

    ...stamps,
  },
  (t) => [index("availability_rules_profile_idx").on(t.teacherProfileId)],
);

export const availabilityExceptions = pgTable(
  "availability_exceptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teacherProfileId: uuid("teacher_profile_id")
      .notNull()
      .references(() => teacherProfiles.id, { onDelete: "cascade" }),

    date: date("date", { mode: "string" }).notNull(),
    kind: availabilityExceptionKindEnum("kind").notNull(),
    /** Null on a whole-day block; set when overriding the day's hours. */
    startMinute: integer("start_minute"),
    endMinute: integer("end_minute"),
    note: text("note"),

    ...stamps,
  },
  (t) => [index("availability_exceptions_profile_date_idx").on(t.teacherProfileId, t.date)],
);

/* ────────────────────────────────────────────────────────────────────────────
   Lessons

   One lesson session, many bookings. That is already true for group gigs and
   costs nothing for one-to-one, so the shape lands now rather than in S7.
   ──────────────────────────────────────────────────────────────────────────── */

export const lessonSessions = pgTable(
  "lesson_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teacherProfileId: uuid("teacher_profile_id").references(() => teacherProfiles.id, {
      onDelete: "set null",
    }),
    gigId: uuid("gig_id").references(() => gigs.id, { onDelete: "set null" }),

    status: lessonSessionStatusEnum("status").notNull().default("scheduled"),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),

    /* Whereby Embedded. The room is created on payment success, never in the
       browser, and the host url is the teacher's alone. */
    wherebyMeetingId: text("whereby_meeting_id"),
    wherebyRoomName: text("whereby_room_name"),
    roomUrl: text("room_url"),
    hostRoomUrl: text("host_room_url"),

    recordingId: text("recording_id"),
    recordingStatus: text("recording_status"),
    recordingAvailableAt: ts("recording_available_at"),
    /** Exempts this recording from the 30-day sweep. */
    hold: boolean("hold").notNull().default(false),
    /** When the retention job may delete the recording. */
    deleteAfter: ts("delete_after"),
    recordingDeletedAt: ts("recording_deleted_at"),

    /** Student reminders are per booking; the teacher's is per session. */
    teacherReminder24SentAt: ts("teacher_reminder_24_sent_at"),
    teacherReminder1SentAt: ts("teacher_reminder_1_sent_at"),

    ...stamps,
  },
  (t) => [
    index("lesson_sessions_starts_at_idx").on(t.startsAt),
    index("lesson_sessions_status_idx").on(t.status),
  ],
);

export const lessonSessionParticipants = pgTable(
  "lesson_session_participants",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    lessonSessionId: uuid("lesson_session_id")
      .notNull()
      .references(() => lessonSessions.id, { onDelete: "cascade" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    role: participantRoleEnum("role").notNull(),

    /* One row per join interval, so a dropped connection reads as two
       intervals rather than overwriting the first. */
    joinedAt: ts("joined_at"),
    leftAt: ts("left_at"),
    /** Whereby's own client id, used to pair a leave with its join. */
    clientId: text("client_id"),
    displayName: text("display_name"),

    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("lesson_session_participants_session_idx").on(t.lessonSessionId),
    index("lesson_session_participants_user_idx").on(t.userId),
  ],
);

/* ────────────────────────────────────────────────────────────────────────────
   Bookings

   The student and gig references are nullable on purpose: the pre-pivot
   booking wizard still writes guest rows with no account behind them, and it
   keeps working until S4 replaces it.
   ──────────────────────────────────────────────────────────────────────────── */

export const bookings = pgTable(
  "bookings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** LL- prefixed, quoted by the student in support. */
    reference: text("reference").notNull().unique(),

    studentId: text("student_id").references(() => user.id, { onDelete: "set null" }),
    gigId: uuid("gig_id").references(() => gigs.id, { onDelete: "set null" }),
    teacherProfileId: uuid("teacher_profile_id").references(() => teacherProfiles.id, {
      onDelete: "set null",
    }),
    lessonSessionId: uuid("lesson_session_id").references(() => lessonSessions.id, {
      onDelete: "set null",
    }),

    status: bookingStatusEnum("status").notNull().default("pending"),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    /** The student's zone at the time of booking, for receipts and reminders. */
    timezone: text("timezone").notNull().default("Pacific/Auckland"),

    region: regionEnum("region"),
    currency: currencyEnum("currency"),
    amountMinor: integer("amount_minor"),
    commissionMinor: integer("commission_minor"),
    /** Always 1 today. Group seats stay one row per student. */
    seatCount: integer("seat_count").notNull().default(1),

    /* Legacy single-tutor wizard fields. S4 retires the flow that writes
       them; they stay nullable so old rows keep their detail. */
    guestName: text("guest_name"),
    guestEmail: text("guest_email"),
    guestPhone: text("guest_phone"),
    guestCountry: text("guest_country"),
    guestSubject: text("guest_subject"),
    guestNotes: text("guest_notes"),
    packageId: text("package_id"),
    packageLabel: text("package_label"),

    cancelledAt: ts("cancelled_at"),
    cancelledBy: text("cancelled_by").references(() => user.id, { onDelete: "set null" }),
    cancellationReason: text("cancellation_reason"),
    /** The teacher waiving the under-24-hour forfeit. */
    feeWaived: boolean("fee_waived").notNull().default(false),

    reminder24SentAt: ts("reminder_24_sent_at"),
    reminder1SentAt: ts("reminder_1_sent_at"),

    /* Bumped on every reschedule. A calendar client treats a re-sent .ics with
       the same UID and a higher SEQUENCE as an update to the event it already
       holds; leave it at 0 and the student's calendar collects duplicates. */
    icsSequence: integer("ics_sequence").notNull().default(0),

    ...stamps,
  },
  (t) => [
    index("bookings_student_idx").on(t.studentId),
    index("bookings_session_idx").on(t.lessonSessionId),
    index("bookings_starts_at_idx").on(t.startsAt),
    index("bookings_status_idx").on(t.status),
  ],
);

/**
 * Slot reservations, and the only source of truth for "is this teacher free".
 *
 * A student picks a time before any money moves, so something has to speak for
 * that instant during the minutes they spend on a card form. Nothing did
 * before: two students could pay for the same slot and both be told yes. A row
 * here is that claim, and the unique index on (teacher_profile_id, starts_at)
 * makes the race impossible in the database rather than merely unlikely in the
 * application. Taking a slot is one INSERT ... ON CONFLICT DO UPDATE whose
 * action predicate only lets a caller take over a hold that is neither consumed
 * nor still live, so two students racing cannot both win.
 *
 * The availability engine reads its busy list from this table alone and never
 * joins `bookings`: a pending checkout blocks the slot before a booking exists,
 * and a cancelled booking frees it by moving its hold to `released`.
 *
 * The price fields are frozen here at intent time and read back by the webhook.
 * A webhook carries no session and no `ll_region` cookie, so it cannot detect a
 * region or re-derive a price; what it can do is compare what the provider says
 * it captured against what we recorded before we asked for it.
 */
export const bookingHolds = pgTable(
  "booking_holds",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** LL- prefixed. Minted once, sent to the provider as the order id, and
        reused verbatim as bookings.reference. There is only ever one. */
    reference: text("reference").notNull().unique(),

    gigId: uuid("gig_id")
      .notNull()
      .references(() => gigs.id, { onDelete: "cascade" }),
    teacherProfileId: uuid("teacher_profile_id")
      .notNull()
      .references(() => teacherProfiles.id, { onDelete: "cascade" }),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),

    /* Set only when this hold is one session of an accepted custom offer (S6).
       Null for every ordinary single-lesson checkout.

       It is what gets a payment handler from the ONE reference a provider echoes
       back to the other N-1 sessions of the same plan. Nothing else can: an
       accepted offer of five sessions is five holds and five references, and
       Stripe's metadata or PayHere's order id carries exactly one of them. The
       alternative would be putting the offer id in a provider custom field, and
       PayHere's `md5sig` covers only merchant_id, order_id, payhere_amount,
       payhere_currency, status_code and the secret, so such a field is unsigned
       and attacker-controllable. Letting an unsigned value choose which bookings
       to create would be a hole; a foreign key on our own row cannot be.

       `offers` is declared further down this file; Drizzle's `.references(() =>
       ...)` is lazy, so the forward reference is fine. */
    offerId: uuid("offer_id").references(() => offers.id, { onDelete: "set null" }),

    /* S7 groups. True for every one-to-one hold, which is what makes this
       migration a no-op for every row already in the table: the default
       backfills every existing hold to exactly the behaviour it already had.
       A group SEAT hold is taken with `exclusive: false`, which lifts it out
       of `booking_holds_slot_uidx` below and lets many students hold seats of
       the same (teacher, instant) at once. It is never true and false for the
       same gig at the same instant: a teacher's calendar has one occupant per
       moment, and `one_on_one` is that occupant when it exists at all. */
    exclusive: boolean("exclusive").notNull().default(true),

    /* S7 groups. Null for every one-to-one and every offer hold, exactly like
       `offerId` is null for an ordinary checkout. Set only on a group seat
       hold, to the `lesson_sessions` row the teacher already created when they
       scheduled the occurrence (see `lessonSessions`'s own comment). This is
       what lets `fulfilPayment` attach a second, third, fourth booking to a
       session that already exists instead of the fresh insert every call
       makes today: the FK is read straight off the claimed hold, so fulfilment
       never has to guess which occurrence a seat belongs to by matching
       `(teacher_profile_id, starts_at)` and getting it wrong the one time a
       teacher's calendar is briefly ambiguous. */
    lessonSessionId: uuid("lesson_session_id").references(() => lessonSessions.id, {
      onDelete: "set null",
    }),

    status: bookingHoldStatusEnum("status").notNull().default("pending"),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    /** The student's zone at the moment they picked the slot. */
    timezone: text("timezone").notNull(),

    /* Frozen at intent time. See the note above on why the webhook cannot
       work any of this out for itself. */
    region: regionEnum("region").notNull(),
    currency: currencyEnum("currency").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    commissionMinor: integer("commission_minor").notNull(),

    /* Also frozen: configuration can change between taking the hold and the
       provider reporting back, and a payment nobody can attribute to a
       provider is a payment nobody can reconcile. */
    provider: paymentProviderEnum("provider").notNull(),
    /** Stripe PaymentIntent id, or the PayHere order id. Null until created. */
    providerRef: text("provider_ref"),

    expiresAt: ts("expires_at").notNull(),
    consumedAt: ts("consumed_at"),
    note: text("note"),

    ...stamps,
  },
  (t) => [
    /* The double-booking guard, S7 narrowed to the case it always meant: one
       EXCLUSIVE occupant per (teacher, instant). Partial rather than
       unconditional as of S7, because a Postgres partial index can only test
       columns on its own table, which is why `exclusive` is denormalised onto
       this row instead of joining `gigs.type` here. Every one-to-one hold
       still gets `exclusive = true` by column default, so this index still
       covers exactly the rows it always covered and refuses exactly the
       inserts it always refused: this migration changes no behaviour for a
       gig type that existed before S7. */
    uniqueIndex("booking_holds_slot_uidx")
      .on(t.teacherProfileId, t.startsAt)
      .where(sql`${t.exclusive} = true`),
    /* The group-seat guard: one seat per student per occurrence. Scoped to
       `exclusive = false` so it never competes with the index above for the
       same row, and keyed by student rather than by row count, so retaking an
       expired seat hold (the same takeover the exclusive branch already does)
       reuses this row instead of colliding with it. It does not, by itself,
       cap an occurrence at its seat capacity: that is a COUNT under a row lock
       inside `fulfilPayment`, not something a unique index can express, since
       capacity is a number bigger than one. */
    uniqueIndex("booking_holds_seat_uidx")
      .on(t.teacherProfileId, t.startsAt, t.studentId)
      .where(sql`${t.exclusive} = false`),
    index("booking_holds_student_idx").on(t.studentId),
    index("booking_holds_expires_idx").on(t.expiresAt),
    index("booking_holds_provider_ref_idx").on(t.providerRef),
    /* Read once per payment, to turn the lead reference into the whole plan. */
    index("booking_holds_offer_idx").on(t.offerId),
    /* Read once per group payment, to find the occurrence a seat belongs to. */
    index("booking_holds_lesson_session_idx").on(t.lessonSessionId),
  ],
);

/* ────────────────────────────────────────────────────────────────────────────
   Money

   `payments` is what a provider charged. `ledger_entries` is what the platform
   and the teacher each earned from it. They are separate because a refund
   changes the ledger without erasing the payment.
   ──────────────────────────────────────────────────────────────────────────── */

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    /** S9's order-checkout FK. Distinct from `orderId` below, which is the
        human LL- reference text column PayHere/Stripe already send back;
        this is a real uuid FK to `orders.id`. */
    orderRowId: uuid("order_row_id").references(() => orders.id, { onDelete: "set null" }),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),

    provider: paymentProviderEnum("provider").notNull(),
    status: paymentStatusEnum("status").notNull().default("pending"),

    /** Our order id, the LL- reference sent to the provider. */
    orderId: text("order_id"),
    /** The provider's own id, used to make webhook replays idempotent. */
    providerPaymentId: text("provider_payment_id"),

    amountMinor: integer("amount_minor").notNull(),
    currency: currencyEnum("currency").notNull(),
    region: regionEnum("region"),

    refundedMinor: integer("refunded_minor").notNull().default(0),
    paidAt: ts("paid_at"),
    refundedAt: ts("refunded_at"),
    failureReason: text("failure_reason"),
    /** The raw notify or webhook body, kept for reconciliation. */
    rawPayload: jsonb("raw_payload"),

    ...stamps,
  },
  (t) => [
    uniqueIndex("payments_provider_payment_uidx").on(t.provider, t.providerPaymentId),
    index("payments_order_id_idx").on(t.orderId),
    index("payments_booking_idx").on(t.bookingId),
    index("payments_order_row_idx").on(t.orderRowId),
  ],
);

export const ledgerEntries = pgTable(
  "ledger_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    /* S11: the order-session-sourced counterpart to bookingId above. Nullable,
       parallel FK - bookings still exists (deferred to S12, see
       BUILD-PLAYBOOK-V2.md S11 contract's traced verdict), so a row is
       created against exactly one of the two, never both. Declared below;
       the arrow keeps the reference lazy so declaration order doesn't matter. */
    orderSessionId: uuid("order_session_id").references(() => orderSessions.id, {
      onDelete: "set null",
    }),
    paymentId: uuid("payment_id").references(() => payments.id, { onDelete: "set null" }),
    teacherProfileId: uuid("teacher_profile_id").references(() => teacherProfiles.id, {
      onDelete: "set null",
    }),
    /* Declared below; the arrow keeps the reference lazy so the order of
       declarations in this file does not matter. */
    payoutBatchId: uuid("payout_batch_id").references(() => payoutBatches.id, {
      onDelete: "set null",
    }),

    type: ledgerEntryTypeEnum("type").notNull().default("booking"),
    /** gross - commission = net. 20% commission, in minor units. */
    grossMinor: integer("gross_minor").notNull(),
    commissionMinor: integer("commission_minor").notNull(),
    netMinor: integer("net_minor").notNull(),
    currency: currencyEnum("currency").notNull(),

    /** End of the dispute window; a batch may not pick a row up before this. */
    availableAt: ts("available_at"),
    note: text("note"),

    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("ledger_entries_teacher_idx").on(t.teacherProfileId),
    index("ledger_entries_batch_idx").on(t.payoutBatchId),
    index("ledger_entries_order_session_idx").on(t.orderSessionId),
  ],
);

export const payoutBatches = pgTable(
  "payout_batches",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference").notNull().unique(),
    currency: currencyEnum("currency").notNull(),

    periodStart: ts("period_start"),
    periodEnd: ts("period_end"),

    status: payoutBatchStatusEnum("status").notNull().default("draft"),
    totalNetMinor: integer("total_net_minor").notNull().default(0),

    exportedAt: ts("exported_at"),
    paidAt: ts("paid_at"),
    paidBy: text("paid_by").references(() => user.id, { onDelete: "set null" }),
    notes: text("notes"),

    ...stamps,
  },
  (t) => [index("payout_batches_status_idx").on(t.status)],
);

/* ────────────────────────────────────────────────────────────────────────────
   Chat, custom offers and reports
   ──────────────────────────────────────────────────────────────────────────── */

export const customRequests = pgTable(
  "custom_requests",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    teacherProfileId: uuid("teacher_profile_id")
      .notNull()
      .references(() => teacherProfiles.id, { onDelete: "cascade" }),

    subject: text("subject").notNull(),
    goals: text("goals"),
    preferredSchedule: text("preferred_schedule"),
    sessionsPerWeek: integer("sessions_per_week"),
    /** Optional. Minor units in the student's active currency. */
    budgetMinor: integer("budget_minor"),
    budgetCurrency: currencyEnum("budget_currency"),

    status: customRequestStatusEnum("status").notNull().default("open"),

    ...stamps,
  },
  (t) => [index("custom_requests_teacher_idx").on(t.teacherProfileId)],
);

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    studentId: text("student_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    teacherProfileId: uuid("teacher_profile_id")
      .notNull()
      .references(() => teacherProfiles.id, { onDelete: "cascade" }),

    /* A thread needs a reason to exist: a booking, a custom request, or (S11)
       an order. There are no cold messages to a child. */
    source: conversationSourceEnum("source").notNull(),
    bookingId: uuid("booking_id").references(() => bookings.id, { onDelete: "set null" }),
    customRequestId: uuid("custom_request_id").references(() => customRequests.id, {
      onDelete: "set null",
    }),
    /* S11: added inert, populated by nobody this session - wiring an actual
       "order" conversation writer is a real, undecided product question
       (who initiates - student, teacher, or a new admin-write capability),
       flagged rather than assumed. See BUILD-PLAYBOOK-V2.md S11 contract,
       Build A non-goals. */
    orderId: uuid("order_id").references(() => orders.id, { onDelete: "set null" }),
    orderSessionId: uuid("order_session_id").references(() => orderSessions.id, {
      onDelete: "set null",
    }),

    lastMessageAt: ts("last_message_at"),
    studentLastReadAt: ts("student_last_read_at"),
    teacherLastReadAt: ts("teacher_last_read_at"),

    /** One notification email per recipient per conversation per 30 minutes. */
    studentNotifiedAt: ts("student_notified_at"),
    teacherNotifiedAt: ts("teacher_notified_at"),

    ...stamps,
  },
  (t) => [
    index("conversations_student_idx").on(t.studentId),
    index("conversations_teacher_idx").on(t.teacherProfileId),
    index("conversations_last_message_idx").on(t.lastMessageAt),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    senderId: text("sender_id").references(() => user.id, { onDelete: "set null" }),

    body: text("body").notNull(),

    /* A blocked message is stored but never delivered: the recipient does not
       see it, it sends no email, and it does not move last_message_at. */
    blocked: boolean("blocked").notNull().default(false),
    filterMatches: jsonb("filter_matches").$type<string[]>(),

    readAt: ts("read_at"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [index("messages_conversation_idx").on(t.conversationId, t.createdAt)],
);

export const offers = pgTable(
  "offers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    conversationId: uuid("conversation_id")
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    customRequestId: uuid("custom_request_id").references(() => customRequests.id, {
      onDelete: "set null",
    }),
    teacherProfileId: uuid("teacher_profile_id")
      .notNull()
      .references(() => teacherProfiles.id, { onDelete: "cascade" }),
    gigId: uuid("gig_id").references(() => gigs.id, { onDelete: "set null" }),

    sessionsCount: integer("sessions_count").notNull(),
    durationMinutes: integer("duration_minutes").notNull(),
    /** Concrete ISO instants, so accepting needs no further input. */
    proposedTimes: jsonb("proposed_times").$type<string[]>().notNull().default([]),

    totalMinor: integer("total_minor").notNull(),
    currency: currencyEnum("currency").notNull(),

    status: offerStatusEnum("status").notNull().default("sent"),
    expiresAt: ts("expires_at"),
    respondedAt: ts("responded_at"),

    ...stamps,
  },
  (t) => [index("offers_conversation_idx").on(t.conversationId)],
);

export const reports = pgTable(
  "reports",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reporterId: text("reporter_id").references(() => user.id, { onDelete: "set null" }),

    targetType: reportTargetEnum("target_type").notNull(),
    messageId: uuid("message_id").references(() => messages.id, { onDelete: "set null" }),
    lessonSessionId: uuid("lesson_session_id").references(() => lessonSessions.id, {
      onDelete: "set null",
    }),
    teacherProfileId: uuid("teacher_profile_id").references(() => teacherProfiles.id, {
      onDelete: "set null",
    }),
    targetUserId: text("target_user_id").references(() => user.id, { onDelete: "set null" }),

    reason: text("reason").notNull(),
    detail: text("detail"),

    /* HDCA timestamps. Each transition is stamped, never inferred. */
    state: reportStateEnum("state").notNull().default("received"),
    receivedAt: ts("received_at").notNull().defaultNow(),
    authorNotifiedAt: ts("author_notified_at"),
    responseDueAt: ts("response_due_at"),
    respondedAt: ts("responded_at"),
    resolvedAt: ts("resolved_at"),
    outcome: text("outcome"),
    handledBy: text("handled_by").references(() => user.id, { onDelete: "set null" }),

    ...stamps,
  },
  (t) => [index("reports_state_idx").on(t.state)],
);

/* ────────────────────────────────────────────────────────────────────────────
   Subjects, courses and admin-arranged orders (S8 pivot)

   Admin owns the price list from here on. `subject_categories` is a
   self-referencing tree (parent -> child -> ... ), `courses` is the leaf that
   actually carries a price, one row per currency, same shape `gigs`' price
   columns always had. `teacher_subjects` is the enforcement mechanism for
   "what can this teacher be booked for" going forward; `teacher_profiles.
   subjects` (jsonb) stays as descriptive text on the public profile only.
   ──────────────────────────────────────────────────────────────────────────── */

export const subjectCategories = pgTable(
  "subject_categories",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Null = top level (e.g. "CIMA"). Self-referencing, arbitrary depth. */
    parentId: uuid("parent_id").references((): AnyPgColumn => subjectCategories.id, {
      onDelete: "cascade",
    }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    sortOrder: integer("sort_order").notNull().default(0),
    /** Soft-hide without deleting; an order may still reference a retired
        category via its course. */
    isActive: boolean("is_active").notNull().default(true),
    ...stamps,
  },
  (t) => [index("subject_categories_parent_idx").on(t.parentId)],
);

export const courses = pgTable(
  "courses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** restrict, not cascade: an admin cannot orphan a priced, purchased
        course by deleting its category. */
    categoryId: uuid("category_id")
      .notNull()
      .references(() => subjectCategories.id, { onDelete: "restrict" }),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    description: text("description"),
    /* Admin-set, same shape as the old gigs.price_* columns. Assumed flat
       per-hour rate (see BUILD-PLAYBOOK-V2.md §2.1 OQ11): total charged is
       price_<ccy> * hoursPurchased. */
    priceLkr: price("price_lkr").notNull().default(0),
    priceNzd: price("price_nzd").notNull().default(0),
    priceAud: price("price_aud").notNull().default(0),
    priceUsd: price("price_usd").notNull().default(0),
    isActive: boolean("is_active").notNull().default(true),
    ...stamps,
  },
  (t) => [
    uniqueIndex("courses_category_slug_uidx").on(t.categoryId, t.slug),
    index("courses_is_active_idx").on(t.isActive),
  ],
);

/** Which courses a teacher is qualified to teach. Admin-assigned only in S8;
    no teacher-facing view or approval workflow (see Builder B's notes). */
export const teacherSubjects = pgTable(
  "teacher_subjects",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    teacherProfileId: uuid("teacher_profile_id")
      .notNull()
      .references(() => teacherProfiles.id, { onDelete: "cascade" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "cascade" }),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [uniqueIndex("teacher_subjects_profile_course_uidx").on(t.teacherProfileId, t.courseId)],
);

/* ────────────────────────────────────────────────────────────────────────────
   Orders, order sessions, bank transfer slips, Google Calendar connection

   Built now, empty, and read/written by nothing until S9 (orders),
   S10 (bank_transfer_slips), S11 (order_sessions), S12
   (google_calendar_connections). Do not add code against these tables in S8.
   ──────────────────────────────────────────────────────────────────────────── */

export const orders = pgTable(
  "orders",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    reference: text("reference").notNull().unique(),
    studentId: text("student_id").references(() => user.id, { onDelete: "set null" }),
    courseId: uuid("course_id")
      .notNull()
      .references(() => courses.id, { onDelete: "restrict" }),
    hoursPurchased: numeric("hours_purchased", { precision: 6, scale: 2, mode: "number" }).notNull(),
    comment: text("comment"),
    region: regionEnum("region").notNull(),
    currency: currencyEnum("currency").notNull(),
    amountMinor: integer("amount_minor").notNull(),
    /** Estimate only, computed once via splitCommission() against the whole
        order. Never read by payouts.ts. See BUILD-PLAYBOOK-V2.md §2.1. */
    commissionMinor: integer("commission_minor").notNull(),
    paymentMethod: orderPaymentMethodEnum("payment_method").notNull(),
    status: orderStatusEnum("status").notNull().default("pending_payment"),
    ...stamps,
  },
  (t) => [
    index("orders_student_idx").on(t.studentId),
    index("orders_status_idx").on(t.status),
  ],
);

export const bankTransferSlips = pgTable(
  "bank_transfer_slips",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    /** Key into storage.ts's private area, prefix bank-transfer-slips. */
    storagePath: text("storage_path").notNull(),
    originalFilename: text("original_filename"),
    contentType: text("content_type"),
    byteSize: integer("byte_size"),
    reviewStatus: slipReviewStatusEnum("review_status").notNull().default("pending"),
    reviewNotes: text("review_notes"),
    reviewedBy: text("reviewed_by").references(() => user.id, { onDelete: "set null" }),
    reviewedAt: ts("reviewed_at"),
    ...stamps,
  },
  (t) => [
    /* One slip per order, enforced by the database rather than by a
       read-then-write in the upload route, exactly like
       teacher_documents_profile_kind_uidx. A resubmission upserts against
       this index instead of racing a second insert. */
    uniqueIndex("bank_transfer_slips_order_uidx").on(t.orderId),
  ],
);

export const orderSessions = pgTable(
  "order_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    orderId: uuid("order_id")
      .notNull()
      .references(() => orders.id, { onDelete: "cascade" }),
    /** restrict: reassigning a teacher is an explicit admin action (cancel +
        recreate), never a silent FK nullification. */
    teacherProfileId: uuid("teacher_profile_id")
      .notNull()
      .references(() => teacherProfiles.id, { onDelete: "restrict" }),
    status: orderSessionStatusEnum("status").notNull().default("held"),
    hours: numeric("hours", { precision: 6, scale: 2, mode: "number" }).notNull(),
    startsAt: ts("starts_at").notNull(),
    endsAt: ts("ends_at").notNull(),
    timezone: text("timezone").notNull(),
    googleEventId: text("google_event_id"),
    googleMeetLink: text("google_meet_link"),
    notifiedStudentAt: ts("notified_student_at"),
    notifiedTeacherAt: ts("notified_teacher_at"),
    cancelledAt: ts("cancelled_at"),
    cancelledBy: text("cancelled_by").references(() => user.id, { onDelete: "set null" }),
    cancellationReason: text("cancellation_reason"),
    createdBy: text("created_by").references(() => user.id, { onDelete: "set null" }),
    ...stamps,
  },
  (t) => [
    index("order_sessions_order_idx").on(t.orderId),
    index("order_sessions_teacher_idx").on(t.teacherProfileId),
    index("order_sessions_starts_at_idx").on(t.startsAt),
    /* The double-booking guard for admin scheduling. Replaces booking_holds
       for this flow outright; see BUILD-PLAYBOOK-V2.md §2.1. */
    uniqueIndex("order_sessions_teacher_starts_uidx")
      .on(t.teacherProfileId, t.startsAt)
      .where(sql`${t.status} in ('held','booked')`),
  ],
);

export const googleCalendarConnections = pgTable("google_calendar_connections", {
  id: uuid("id").primaryKey().defaultRandom(),
  googleAccountEmail: text("google_account_email"),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  tokenExpiresAt: ts("token_expires_at"),
  scope: text("scope"),
  connectedBy: text("connected_by").references(() => user.id, { onDelete: "set null" }),
  connectedAt: ts("connected_at"),
  ...stamps,
});

/* ────────────────────────────────────────────────────────────────────────────
   Audit

   Every admin action that touches a person: approvals, recording views,
   refunds, suspensions, payout batches.
   ──────────────────────────────────────────────────────────────────────────── */

export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entityType: text("entity_type"),
    entityId: text("entity_id"),
    detail: jsonb("detail"),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    createdAt: ts("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("audit_log_actor_idx").on(t.actorId),
    index("audit_log_entity_idx").on(t.entityType, t.entityId),
    index("audit_log_created_at_idx").on(t.createdAt),
  ],
);

/* ────────────────────────────────────────────────────────────────────────────
   Row types
   ──────────────────────────────────────────────────────────────────────────── */

export type User = typeof user.$inferSelect;
export type NewUser = typeof user.$inferInsert;
export type Consent = typeof consents.$inferSelect;
export type NewConsent = typeof consents.$inferInsert;
export type TeacherProfile = typeof teacherProfiles.$inferSelect;
export type TeacherDocument = typeof teacherDocuments.$inferSelect;
export type TeacherApplicationEvent = typeof teacherApplicationEvents.$inferSelect;
export type Gig = typeof gigs.$inferSelect;
export type NewGig = typeof gigs.$inferInsert;
export type Booking = typeof bookings.$inferSelect;
export type NewBooking = typeof bookings.$inferInsert;
export type BookingHold = typeof bookingHolds.$inferSelect;
export type NewBookingHold = typeof bookingHolds.$inferInsert;
export type AvailabilityRule = typeof availabilityRules.$inferSelect;
export type AvailabilityException = typeof availabilityExceptions.$inferSelect;
export type LessonSession = typeof lessonSessions.$inferSelect;
export type Payment = typeof payments.$inferSelect;
export type NewPayment = typeof payments.$inferInsert;
export type LedgerEntry = typeof ledgerEntries.$inferSelect;
export type PayoutBatch = typeof payoutBatches.$inferSelect;
export type Conversation = typeof conversations.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type Offer = typeof offers.$inferSelect;
export type Report = typeof reports.$inferSelect;
export type AuditLogEntry = typeof auditLog.$inferSelect;

export type SubjectCategory = typeof subjectCategories.$inferSelect;
export type NewSubjectCategory = typeof subjectCategories.$inferInsert;
export type Course = typeof courses.$inferSelect;
export type NewCourse = typeof courses.$inferInsert;
export type TeacherSubject = typeof teacherSubjects.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type BankTransferSlip = typeof bankTransferSlips.$inferSelect;
export type OrderSession = typeof orderSessions.$inferSelect;
export type GoogleCalendarConnection = typeof googleCalendarConnections.$inferSelect;

export type Region = (typeof regionEnum.enumValues)[number];
export type Currency = (typeof currencyEnum.enumValues)[number];
