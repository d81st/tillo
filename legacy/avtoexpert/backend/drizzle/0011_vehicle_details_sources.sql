ALTER TABLE "reports" ADD COLUMN "manufacturer" varchar(100);--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "modification" varchar(100);--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "equipment" varchar(100);--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "seats" integer;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "doors" integer;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "engine_volume" integer;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "engine_power" integer;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "engine_cylinders" integer;--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "paint_type" varchar(50);--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "analog1_source" varchar(500);--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "analog2_source" varchar(500);--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "analog3_source" varchar(500);--> statement-breakpoint
ALTER TABLE "reports" ADD COLUMN "hourly_sources" jsonb;