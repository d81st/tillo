ALTER TABLE "photos" ADD COLUMN "fingerprint" text;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "content_hash" varchar(64);--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "content_changed_at" timestamp;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "issued_hash" varchar(64);--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "issued_at" timestamp;--> statement-breakpoint
-- Фото стали обязательными: заполненные заключения без фото возвращаются в работу.
UPDATE "reports" SET "status" = 'incomplete' WHERE "status" = 'complete' AND NOT EXISTS (SELECT 1 FROM "photos" WHERE "photos"."report_id" = "reports"."id");
