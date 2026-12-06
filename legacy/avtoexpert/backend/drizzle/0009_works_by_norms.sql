ALTER TABLE "paint_works" ADD COLUMN "paint_hours" double precision;--> statement-breakpoint
ALTER TABLE "paint_works" ADD COLUMN "polish_hours" double precision;--> statement-breakpoint
ALTER TABLE "repair_works" ADD COLUMN "kind" varchar(20) DEFAULT 'repair';--> statement-breakpoint
ALTER TABLE "repair_works" ADD COLUMN "hours" double precision;--> statement-breakpoint
ALTER TABLE "repair_works" ADD COLUMN "qty" double precision DEFAULT 1;--> statement-breakpoint
ALTER TABLE "repair_works" ADD COLUMN "norm_n" integer;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "norm_column" varchar(20);--> statement-breakpoint
-- Старые работы (сумма без часов): нормо-часы = сумма / нормо-час, чтобы их можно было править по-новому.
UPDATE "repair_works" rw SET "hours" = round(rw."price"::numeric / r."hourly_rate", 2) FROM "reports" r WHERE rw."report_id" = r."id" AND r."hourly_rate" > 0 AND rw."hours" IS NULL AND rw."price" IS NOT NULL;--> statement-breakpoint
UPDATE "paint_works" pw SET "paint_hours" = round(pw."paint_price"::numeric / r."hourly_rate", 2) FROM "reports" r WHERE pw."report_id" = r."id" AND r."hourly_rate" > 0 AND pw."paint_hours" IS NULL AND pw."paint_price" > 0;--> statement-breakpoint
UPDATE "paint_works" pw SET "polish_hours" = round(pw."polish_price"::numeric / r."hourly_rate", 2) FROM "reports" r WHERE pw."report_id" = r."id" AND r."hourly_rate" > 0 AND pw."polish_hours" IS NULL AND pw."polish_price" > 0;
