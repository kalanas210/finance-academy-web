CREATE TYPE "public"."teacher_achievement_review_status" AS ENUM('pending', 'approved', 'rejected');--> statement-breakpoint
CREATE TABLE "teacher_achievements" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"teacher_profile_id" uuid NOT NULL,
	"title" text NOT NULL,
	"issuer" text,
	"year" integer,
	"description" text,
	"storage_path" text NOT NULL,
	"original_filename" text,
	"content_type" text,
	"byte_size" integer,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"review_status" "teacher_achievement_review_status" DEFAULT 'pending' NOT NULL,
	"review_notes" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"published_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "teacher_achievements" ADD CONSTRAINT "teacher_achievements_teacher_profile_id_teacher_profiles_id_fk" FOREIGN KEY ("teacher_profile_id") REFERENCES "public"."teacher_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_achievements" ADD CONSTRAINT "teacher_achievements_reviewed_by_user_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "teacher_achievements_profile_sort_idx" ON "teacher_achievements" USING btree ("teacher_profile_id","sort_order");--> statement-breakpoint
CREATE INDEX "teacher_achievements_review_status_idx" ON "teacher_achievements" USING btree ("review_status");