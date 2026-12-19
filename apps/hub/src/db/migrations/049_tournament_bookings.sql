-- Матч турнира занимает точки обычной бронью: на это время стол нельзя отдать другому гостю.
-- Клиент у такой брони пустой — это не гость, а сам матч. Снятие матча отменяет бронь, строка остаётся.

ALTER TABLE bookings ALTER COLUMN customer_id DROP NOT NULL;
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS tournament_match_id INTEGER REFERENCES tournament_matches(id);
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS bookings_customer_or_match;
ALTER TABLE bookings ADD CONSTRAINT bookings_customer_or_match
  CHECK (customer_id IS NOT NULL OR tournament_match_id IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_bookings_tournament_match ON bookings (tournament_match_id) WHERE tournament_match_id IS NOT NULL;

ALTER TABLE tournament_matches ADD COLUMN IF NOT EXISTS duration_min INTEGER NOT NULL DEFAULT 60
  CHECK (duration_min BETWEEN 15 AND 720);
