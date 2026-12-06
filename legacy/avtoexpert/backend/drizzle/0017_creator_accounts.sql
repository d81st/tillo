ALTER TABLE "creators" ADD COLUMN "must_change_password" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN "password_changed_at" timestamp;--> statement-breakpoint
ALTER TABLE "creators" ADD COLUMN "disabled_at" timestamp;