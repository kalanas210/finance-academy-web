DROP INDEX "bank_transfer_slips_order_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "bank_transfer_slips_order_uidx" ON "bank_transfer_slips" USING btree ("order_id");