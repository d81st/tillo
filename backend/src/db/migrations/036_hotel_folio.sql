-- Гостиница: тариф выходного, мини-бар из общего каталога, предоплата и подтверждение заезда из Telegram.

ALTER TABLE hotel_rooms ADD COLUMN IF NOT EXISTS weekend_rate INTEGER CHECK (weekend_rate IS NULL OR weekend_rate >= 0);
ALTER TABLE hotel_stays ADD COLUMN IF NOT EXISTS weekend_rate INTEGER CHECK (weekend_rate IS NULL OR weekend_rate >= 0);
ALTER TABLE hotel_stays ADD COLUMN IF NOT EXISTS prepaid BIGINT NOT NULL DEFAULT 0;
ALTER TABLE hotel_stays ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMPTZ;
ALTER TABLE hotel_stays ADD COLUMN IF NOT EXISTS guest_confirmed_at TIMESTAMPTZ;

CREATE TABLE IF NOT EXISTS hotel_stay_charges (
  id          SERIAL PRIMARY KEY,
  club_id     INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  stay_id     INTEGER NOT NULL REFERENCES hotel_stays(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  name        TEXT NOT NULL,
  price       INTEGER NOT NULL CHECK (price >= 0),
  qty         INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 99),
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_hotel_charges_stay ON hotel_stay_charges (stay_id);

DO $$
DECLARE
  granted boolean := false;
BEGIN
  EXECUTE 'ALTER TABLE hotel_stay_charges ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE hotel_stay_charges FORCE ROW LEVEL SECURITY';
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'hotel_stay_charges' AND policyname = 'club_isolation') THEN
    EXECUTE $p$
      CREATE POLICY club_isolation ON hotel_stay_charges FOR ALL TO tillo_app
        USING (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
        WITH CHECK (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
    $p$;
  END IF;
  EXECUTE 'GRANT SELECT, INSERT, UPDATE ON hotel_stay_charges TO tillo_app';
  EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE hotel_stay_charges_id_seq TO tillo_app';
  IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
    granted := true;
  END IF;
  IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'hotel_stay_charges') IS DISTINCT FROM 'tillo_app' THEN
    EXECUTE 'ALTER TABLE public.hotel_stay_charges OWNER TO tillo_app';
    EXECUTE 'ALTER SEQUENCE public.hotel_stay_charges_id_seq OWNER TO tillo_app';
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
