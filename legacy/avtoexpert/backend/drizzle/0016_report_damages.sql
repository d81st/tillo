ALTER TABLE "reports" ADD COLUMN "damages" jsonb;--> statement-breakpoint
-- Повреждения (акт осмотра) стали обязательными: заполненные заключения без них возвращаются в работу.
UPDATE "reports" SET "status" = 'incomplete' WHERE "status" = 'complete';
