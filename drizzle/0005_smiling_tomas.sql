DROP INDEX "booking_holds_slot_uidx";--> statement-breakpoint
ALTER TABLE "booking_holds" ADD COLUMN "exclusive" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "booking_holds" ADD COLUMN "lesson_session_id" uuid;--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD COLUMN "payout_account_name" text;--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD COLUMN "payout_bank_name" text;--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD COLUMN "payout_branch" text;--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD COLUMN "payout_account_number" text;--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD COLUMN "payout_swift_bic" text;--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD COLUMN "payout_email" text;--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD COLUMN "payout_notes" text;--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD COLUMN "payout_details_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "booking_holds" ADD CONSTRAINT "booking_holds_lesson_session_id_lesson_sessions_id_fk" FOREIGN KEY ("lesson_session_id") REFERENCES "public"."lesson_sessions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "booking_holds_seat_uidx" ON "booking_holds" USING btree ("teacher_profile_id","starts_at","student_id") WHERE "booking_holds"."exclusive" = false;--> statement-breakpoint
CREATE INDEX "booking_holds_lesson_session_idx" ON "booking_holds" USING btree ("lesson_session_id");--> statement-breakpoint
CREATE UNIQUE INDEX "booking_holds_slot_uidx" ON "booking_holds" USING btree ("teacher_profile_id","starts_at") WHERE "booking_holds"."exclusive" = true;