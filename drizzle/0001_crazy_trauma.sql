CREATE TABLE "price_guardrails" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"currency" "currency" NOT NULL,
	"min_price" numeric(12, 2) DEFAULT 0 NOT NULL,
	"max_price" numeric(12, 2) DEFAULT 0 NOT NULL,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "price_guardrails_currency_unique" UNIQUE("currency")
);
--> statement-breakpoint
CREATE TABLE "teacher_application_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"teacher_profile_id" uuid NOT NULL,
	"from_status" "teacher_status",
	"to_status" "teacher_status" NOT NULL,
	"note" text,
	"actor_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD COLUMN "review_note" text;--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD COLUMN "agreement_accepted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD COLUMN "child_safety_declared_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "teacher_profiles" ADD COLUMN "draft_step" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "price_guardrails" ADD CONSTRAINT "price_guardrails_updated_by_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_application_events" ADD CONSTRAINT "teacher_application_events_teacher_profile_id_teacher_profiles_id_fk" FOREIGN KEY ("teacher_profile_id") REFERENCES "public"."teacher_profiles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teacher_application_events" ADD CONSTRAINT "teacher_application_events_actor_id_user_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "teacher_application_events_profile_idx" ON "teacher_application_events" USING btree ("teacher_profile_id","created_at");