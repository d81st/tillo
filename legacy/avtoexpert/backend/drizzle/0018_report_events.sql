CREATE TABLE "report_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"report_id" uuid NOT NULL,
	"report_number" varchar(50),
	"actor_id" uuid,
	"owner_id" uuid,
	"action" varchar(30) NOT NULL,
	"details" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "report_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "report_events" ADD CONSTRAINT "report_events_actor_id_creators_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."creators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "report_events" ADD CONSTRAINT "report_events_owner_id_creators_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."creators"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "report_events_report_idx" ON "report_events" USING btree ("report_id","created_at");--> statement-breakpoint
CREATE INDEX "report_events_created_idx" ON "report_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "report_events_owner_idx" ON "report_events" USING btree ("owner_id");