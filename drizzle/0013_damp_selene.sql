CREATE TYPE "public"."actor_kind" AS ENUM('admin', 'user');--> statement-breakpoint
CREATE TYPE "public"."admin_status" AS ENUM('active', 'disabled');--> statement-breakpoint
CREATE TABLE "admin_accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"issuer" text NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"user_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"id_token" text,
	"access_token_expires_at" timestamp with time zone,
	"refresh_token_expires_at" timestamp with time zone,
	"scope" text,
	"password" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "admin_sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"user_id" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "admin_users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"status" "admin_status" DEFAULT 'active' NOT NULL,
	"disabled_at" timestamp with time zone,
	"last_sign_in_at" timestamp with time zone,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "admin_users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "admin_verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
/* ---------------------------------------------------------------------------
   S13 data steps. Hand-added to this generated file, which is a first for this
   repo, and the reason is that the structure and the data cannot be separated
   here: the nine foreign keys re-pointed below would reject every historical
   row unless the administrators they name already exist in admin_users, and
   actor_kind can only be worked out while user.is_admin still says who was an
   admin. Splitting this into "generate, then remember to run a script" would
   make a half-applied deploy the default outcome. Keep them inside this file.

   Adopt the existing administrators, keeping their id strings exactly. That is
   what lets every historical verified_by / handled_by / reviewed_by row stay
   valid across the FK swap without a single UPDATE touching them.

   No password comes across. These rows have no admin_accounts row at all, so
   none of them can sign in until scripts/admin-account.ts sets a password.
   That is the point: the public password must not open the panel.
   --------------------------------------------------------------------------- */
INSERT INTO "admin_users" ("id", "name", "email", "email_verified", "status", "created_at", "updated_at")
SELECT "id", "name", "email", false, 'active', "created_at", now()
FROM "user"
WHERE "is_admin" = true
ON CONFLICT ("id") DO NOTHING;
--> statement-breakpoint
ALTER TABLE "audit_log" DROP CONSTRAINT "audit_log_actor_id_user_id_fk";
--> statement-breakpoint
ALTER TABLE "bank_transfer_slips" DROP CONSTRAINT "bank_transfer_slips_reviewed_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "google_calendar_connections" DROP CONSTRAINT "google_calendar_connections_connected_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "order_sessions" DROP CONSTRAINT "order_sessions_cancelled_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "order_sessions" DROP CONSTRAINT "order_sessions_created_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "payout_batches" DROP CONSTRAINT "payout_batches_paid_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "reports" DROP CONSTRAINT "reports_handled_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "teacher_achievements" DROP CONSTRAINT "teacher_achievements_reviewed_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "teacher_application_events" DROP CONSTRAINT "teacher_application_events_actor_id_user_id_fk";
--> statement-breakpoint
ALTER TABLE "teacher_documents" DROP CONSTRAINT "teacher_documents_reviewed_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "teacher_profiles" DROP CONSTRAINT "teacher_profiles_verified_by_user_id_fk";
--> statement-breakpoint
ALTER TABLE "audit_log" ADD COLUMN "actor_kind" "actor_kind";--> statement-breakpoint
ALTER TABLE "teacher_application_events" ADD COLUMN "actor_kind" "actor_kind";--> statement-breakpoint
/* Discriminate the two polymorphic actor columns, once, from the only signal
   that can still tell an admin apart from a student or a teacher. After this
   runs, user.is_admin is history and nothing reads it again. Rows whose
   actor_id is null stay null: nobody was behind them. */
UPDATE "audit_log" SET "actor_kind" = 'admin'
WHERE "actor_id" IS NOT NULL AND "actor_id" IN (SELECT "id" FROM "user" WHERE "is_admin" = true);--> statement-breakpoint
UPDATE "audit_log" SET "actor_kind" = 'user'
WHERE "actor_id" IS NOT NULL AND "actor_kind" IS NULL;--> statement-breakpoint
UPDATE "teacher_application_events" SET "actor_kind" = 'admin'
WHERE "actor_id" IS NOT NULL AND "actor_id" IN (SELECT "id" FROM "user" WHERE "is_admin" = true);--> statement-breakpoint
UPDATE "teacher_application_events" SET "actor_kind" = 'user'
WHERE "actor_id" IS NOT NULL AND "actor_kind" IS NULL;--> statement-breakpoint
ALTER TABLE "admin_accounts" ADD CONSTRAINT "admin_accounts_user_id_admin_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."admin_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_sessions" ADD CONSTRAINT "admin_sessions_user_id_admin_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."admin_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_users" ADD CONSTRAINT "admin_users_created_by_admin_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "admin_accounts_issuer_account_id_uidx" ON "admin_accounts" USING btree ("issuer","account_id");--> statement-breakpoint
CREATE INDEX "admin_accounts_user_id_idx" ON "admin_accounts" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "admin_sessions_user_id_idx" ON "admin_sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "admin_verifications_identifier_idx" ON "admin_verifications" USING btree ("identifier");--> statement-breakpoint
ALTER TABLE "bank_transfer_slips" ADD CONSTRAINT "bank_transfer_slips_reviewed_by_admin_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "google_calendar_connections" ADD CONSTRAINT "google_calendar_connections_connected_by_admin_users_id_fk" FOREIGN KEY ("connected_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_sessions" ADD CONSTRAINT "order_sessions_cancelled_by_admin_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_sessions" ADD CONSTRAINT "order_sessions_created_by_admin_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_batches" ADD CONSTRAINT "payout_batches_paid_by_admin_users_id_fk" FOREIGN KEY ("paid_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_handled_by_admin_users_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_achievements" ADD CONSTRAINT "teacher_achievements_reviewed_by_admin_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_documents" ADD CONSTRAINT "teacher_documents_reviewed_by_admin_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD CONSTRAINT "teacher_profiles_verified_by_admin_users_id_fk" FOREIGN KEY ("verified_by") REFERENCES "public"."admin_users"("id") ON DELETE set null ON UPDATE no action;