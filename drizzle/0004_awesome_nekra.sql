ALTER TABLE "booking_holds" ADD COLUMN "offer_id" uuid;--> statement-breakpoint
ALTER TABLE "booking_holds" ADD CONSTRAINT "booking_holds_offer_id_offers_id_fk" FOREIGN KEY ("offer_id") REFERENCES "public"."offers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "booking_holds_offer_idx" ON "booking_holds" USING btree ("offer_id");