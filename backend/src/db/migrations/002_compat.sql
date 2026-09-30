-- 002: выравнивание старых баз.
-- Базы, созданные из ранних версий (setup_supabase.sql), могли не получить колонки,
-- добавленные позже в schema.sql: CREATE TABLE IF NOT EXISTS их не добавляет.

ALTER TABLE users    ADD COLUMN IF NOT EXISTS is_active     BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE stations ADD COLUMN IF NOT EXISTS group_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE stations ADD COLUMN IF NOT EXISTS group_rate    INTEGER;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS players_count INTEGER;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS rate_kind     TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS shift_id      INTEGER REFERENCES shifts(id);
CREATE INDEX IF NOT EXISTS idx_sessions_shift ON sessions (shift_id);
