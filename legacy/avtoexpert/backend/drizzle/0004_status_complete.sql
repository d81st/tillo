-- Report status becomes a derived property: 'complete' when every required field
-- is filled and at least one repair work exists, otherwise 'incomplete'.
UPDATE reports SET status = 'complete' WHERE status = 'completed';--> statement-breakpoint
UPDATE reports SET status = 'incomplete' WHERE status = 'draft';--> statement-breakpoint
ALTER TABLE reports ALTER COLUMN status SET DEFAULT 'incomplete';--> statement-breakpoint
ALTER TABLE reports ADD CONSTRAINT reports_status_check CHECK (status IN ('incomplete', 'complete'));
