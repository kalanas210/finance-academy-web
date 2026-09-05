ALTER TABLE "booking_holds" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "bookings" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "custom_requests" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "gigs" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lesson_session_participants" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "lesson_sessions" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "offers" DISABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP TABLE "booking_holds" CASCADE;--> statement-breakpoint
DROP TABLE "bookings" CASCADE;--> statement-breakpoint
DROP TABLE "custom_requests" CASCADE;--> statement-breakpoint
DROP TABLE "gigs" CASCADE;--> statement-breakpoint
DROP TABLE "lesson_session_participants" CASCADE;--> statement-breakpoint
DROP TABLE "lesson_sessions" CASCADE;--> statement-breakpoint
DROP TABLE "offers" CASCADE;--> statement-breakpoint
ALTER TABLE "conversations" DROP COLUMN "booking_id";--> statement-breakpoint
ALTER TABLE "conversations" DROP COLUMN "custom_request_id";--> statement-breakpoint
DROP TYPE "public"."booking_hold_status";--> statement-breakpoint
DROP TYPE "public"."booking_status";--> statement-breakpoint
DROP TYPE "public"."custom_request_status";--> statement-breakpoint
DROP TYPE "public"."gig_status";--> statement-breakpoint
DROP TYPE "public"."gig_type";--> statement-breakpoint
DROP TYPE "public"."lesson_session_status";--> statement-breakpoint
DROP TYPE "public"."offer_status";--> statement-breakpoint
DROP TYPE "public"."participant_role";