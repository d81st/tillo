-- Передача смены и объявления:
-- • записка следующей смене (кассир пишет при сдаче, следующий видит при открытии);
-- • чек-лист открытия и закрытия смены (пункты задаёт владелец, отметки хранятся в смене);
-- • объявления владельца для всех сотрудников на пульте.

ALTER TABLE shifts
  ADD COLUMN IF NOT EXISTS handover_note TEXT NOT NULL DEFAULT '' CHECK (char_length(handover_note) <= 1000),
  ADD COLUMN IF NOT EXISTS checklist JSONB NOT NULL DEFAULT '{"open":[],"close":[]}'::jsonb;

ALTER TABLE business_settings
  ADD COLUMN IF NOT EXISTS checklist_open TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(checklist_open) <= 20),
  ADD COLUMN IF NOT EXISTS checklist_close TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(checklist_close) <= 20);

CREATE TABLE IF NOT EXISTS announcements (
  id          SERIAL PRIMARY KEY,
  club_id     INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  text        TEXT NOT NULL CHECK (char_length(text) BETWEEN 1 AND 500),
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ,
  deleted_at  TIMESTAMPTZ,
  deleted_by  INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_announcements_club ON announcements (club_id, created_at DESC);

ALTER TABLE announcements ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gameclub_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'announcements' AND policyname = 'club_isolation') THEN
      CREATE POLICY club_isolation ON announcements FOR ALL TO gameclub_app
        USING (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
        WITH CHECK (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()));
    END IF;
    -- Объявления не удаляются физически: снятое остаётся в истории (deleted_at)
    GRANT SELECT, INSERT, UPDATE ON announcements TO gameclub_app;
    REVOKE DELETE, TRUNCATE ON announcements FROM gameclub_app;
    GRANT USAGE, SELECT ON SEQUENCE announcements_id_seq TO gameclub_app;
  END IF;
END $$;
