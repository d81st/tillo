ALTER TABLE "reports" ADD COLUMN "bargain_pct" integer;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "production_stop_year" integer;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "car_class" varchar(10);--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "car_length_m" double precision;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "is_local" boolean;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "usage_type" varchar(20);--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "region_type" varchar(20);--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "parts_discontinued" boolean;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "prior_accidents" boolean;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "many_owners" boolean;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "economic_wear_pct" double precision;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "manual_wear_pct" double precision;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "wear_condition" varchar(30);--> statement-breakpoint
-- Старое поле depreciation_pct (выбор 90–95%) по смыслу было коэффициентом торга.
UPDATE "reports" SET "bargain_pct" = "depreciation_pct" WHERE "depreciation_pct" IS NOT NULL;--> statement-breakpoint
-- Класс автомобиля стал обязательным: заключения без него больше не «заполнены».
UPDATE "reports" SET "status" = 'incomplete' WHERE "status" = 'complete' AND "car_class" IS NULL;