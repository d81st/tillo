DROP INDEX "report_events_created_idx";--> statement-breakpoint
DROP INDEX "reports_creator_idx";--> statement-breakpoint
DROP INDEX "report_events_report_idx";--> statement-breakpoint
CREATE INDEX "report_events_updated_idx" ON "report_events" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "reports_creator_updated_idx" ON "reports" USING btree ("creator_id","updated_at");--> statement-breakpoint
CREATE INDEX "reports_updated_idx" ON "reports" USING btree ("updated_at");--> statement-breakpoint
CREATE INDEX "reports_report_date_idx" ON "reports" USING btree ("report_date");--> statement-breakpoint
CREATE INDEX "report_events_report_idx" ON "report_events" USING btree ("report_id","id");