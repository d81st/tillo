ALTER TABLE "auth_failures" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "creators" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "experts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "materials" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "paint_works" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "photos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "repair_works" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "spare_parts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE INDEX "experts_creator_idx" ON "experts" USING btree ("creator_id");--> statement-breakpoint
CREATE INDEX "materials_report_idx" ON "materials" USING btree ("report_id");--> statement-breakpoint
CREATE INDEX "paint_works_report_idx" ON "paint_works" USING btree ("report_id");--> statement-breakpoint
CREATE INDEX "repair_works_report_idx" ON "repair_works" USING btree ("report_id");--> statement-breakpoint
CREATE INDEX "reports_creator_idx" ON "reports" USING btree ("creator_id");--> statement-breakpoint
CREATE INDEX "reports_expert_idx" ON "reports" USING btree ("expert_id");--> statement-breakpoint
CREATE INDEX "spare_parts_report_idx" ON "spare_parts" USING btree ("report_id");