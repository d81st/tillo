ALTER TABLE "materials" ALTER COLUMN "qty" SET DATA TYPE double precision;--> statement-breakpoint
ALTER TABLE "materials" ADD COLUMN "unit" varchar(20);