-- Гостиница: сезонная цена и паспорт гостя.
-- Цена каждой ночи записывается при брони, чтобы поздняя правка сезона не меняла уже обещанный счёт.
-- Паспорт — у этого проживания, не у общего клиента: в номер могут заселить без карточки в справочнике.

CREATE TABLE IF NOT EXISTS hotel_seasons (
  id           SERIAL PRIMARY KEY,
  business_id  INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  starts_on    DATE NOT NULL,
  ends_on      DATE NOT NULL,
  nightly_rate INTEGER NOT NULL CHECK (nightly_rate >= 0),
  weekend_rate INTEGER CHECK (weekend_rate IS NULL OR weekend_rate >= 0),
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  CHECK (ends_on >= starts_on)
);
CREATE INDEX IF NOT EXISTS idx_hotel_seasons_dates ON hotel_seasons (business_id, starts_on, ends_on) WHERE is_active;

CREATE TABLE IF NOT EXISTS hotel_stay_nights (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  stay_id     INTEGER NOT NULL REFERENCES hotel_stays(id),
  night       DATE NOT NULL,
  amount      BIGINT NOT NULL CHECK (amount >= 0),
  UNIQUE (stay_id, night)
);

ALTER TABLE hotel_stays ADD COLUMN IF NOT EXISTS passport TEXT NOT NULL DEFAULT '' CHECK (char_length(passport) <= 20);

DO $$
DECLARE
  t TEXT;
  granted boolean := false;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app')
     AND NOT pg_has_role(current_user, 'tillo_app', 'SET')
     AND current_user <> 'tillo_app' THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
    granted := true;
  END IF;
  FOREACH t IN ARRAY ARRAY['hotel_seasons', 'hotel_stay_nights'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'business_isolation') THEN
        EXECUTE format(
          'CREATE POLICY business_isolation ON %I FOR ALL TO tillo_app
             USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
             WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))', t);
      END IF;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO tillo_app', t);
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO tillo_app', t || '_id_seq');
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
      END IF;
    END IF;
  END LOOP;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
