DROP INDEX "teacher_documents_profile_idx";--> statement-breakpoint
CREATE UNIQUE INDEX "teacher_documents_profile_kind_uidx" ON "teacher_documents" USING btree ("teacher_profile_id","kind");