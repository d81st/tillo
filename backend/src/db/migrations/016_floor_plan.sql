-- План зала: этажи с комнатами и предметами (стены, двери, касса) и место каждой точки на плане.
-- Комнаты и предметы — оформление, они хранятся одним JSON на этаж и сохраняются вместе.
-- Точки — настоящие записи, поэтому их место лежит в самой таблице stations.

CREATE TABLE IF NOT EXISTS floors (
  id          SERIAL PRIMARY KEY,
  club_id     INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  name        TEXT NOT NULL,
  hint        TEXT NOT NULL DEFAULT '',
  width       NUMERIC(5,1) NOT NULL DEFAULT 20 CHECK (width BETWEEN 4 AND 80),
  height      NUMERIC(5,1) NOT NULL DEFAULT 12 CHECK (height BETWEEN 4 AND 80),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  layout      JSONB NOT NULL DEFAULT '{"rooms":[],"items":[]}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_floors_club ON floors (club_id, sort_order);

ALTER TABLE stations
  ADD COLUMN IF NOT EXISTS floor_id INTEGER REFERENCES floors(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS plan_x   NUMERIC(5,1),
  ADD COLUMN IF NOT EXISTS plan_y   NUMERIC(5,1),
  ADD COLUMN IF NOT EXISTS plan_w   NUMERIC(5,1),
  ADD COLUMN IF NOT EXISTS plan_h   NUMERIC(5,1),
  ADD COLUMN IF NOT EXISTS plan_rot SMALLINT NOT NULL DEFAULT 0 CHECK (plan_rot BETWEEN 0 AND 3);

-- ============ Доступ роли приложения и изоляция клубов ============
ALTER TABLE floors ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gameclub_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'floors' AND policyname = 'club_isolation') THEN
      CREATE POLICY club_isolation ON floors FOR ALL TO gameclub_app
        USING (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
        WITH CHECK (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()));
    END IF;
    -- Этаж можно удалить в редакторе: точки с него уходят в «не на плане», сами точки не трогаем
    GRANT SELECT, INSERT, UPDATE, DELETE ON floors TO gameclub_app;
    GRANT USAGE, SELECT ON SEQUENCE floors_id_seq TO gameclub_app;
  END IF;
END $$;
