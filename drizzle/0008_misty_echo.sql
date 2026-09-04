ALTER TABLE "payments" ADD COLUMN "order_row_id" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_order_row_id_orders_id_fk" FOREIGN KEY ("order_row_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "payments_order_row_idx" ON "payments" USING btree ("order_row_id");