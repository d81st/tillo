-- Гостиница: номера и проживания. Каталог товаров и касса не копируются.
-- Выезд становится продажей с stay_id, чтобы ночи не попали в выручку бара.
-- Оплата проживания идёт в журнал payments с источником stay.

ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_industry_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_industry_check
  CHECK (industry IN ('game_club', 'billiard', 'salon', 'shop', 'cafe', 'hotel'));

ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_modules_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_modules_check
  CHECK (modules <@ ARRAY['stations', 'bar', 'shifts', 'expenses', 'bookings', 'debts', 'telegram', 'salon', 'cafe', 'shop', 'delivery', 'hotel']::text[]);

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_source_check;
ALTER TABLE payments ADD CONSTRAINT payments_source_check CHECK (source IN ('session', 'sale', 'debt', 'visit', 'stay'));

CREATE TABLE IF NOT EXISTS hotel_rooms (
  id            SERIAL PRIMARY KEY,
  club_id       INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  name          TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  floor         TEXT NOT NULL DEFAULT '' CHECK (char_length(floor) <= 20),
  beds          INTEGER NOT NULL DEFAULT 1 CHECK (beds BETWEEN 1 AND 12),
  nightly_rate  INTEGER NOT NULL CHECK (nightly_rate >= 0),
  status        TEXT NOT NULL DEFAULT 'free' CHECK (status IN ('free', 'occupied', 'dirty', 'closed')),
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_hotel_room_name ON hotel_rooms (club_id, name);

CREATE TABLE IF NOT EXISTS hotel_stays (
  id             SERIAL PRIMARY KEY,
  club_id        INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  room_id        INTEGER NOT NULL REFERENCES hotel_rooms(id),
  customer_id    INTEGER REFERENCES customers(id),
  guest_name     TEXT NOT NULL DEFAULT '' CHECK (char_length(guest_name) <= 80),
  phone          TEXT NOT NULL DEFAULT '' CHECK (char_length(phone) <= 30),
  arrives_on     DATE NOT NULL,
  departs_on     DATE NOT NULL,
  nightly_rate   INTEGER NOT NULL CHECK (nightly_rate >= 0),
  status         TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'in_house', 'checked_out', 'cancelled', 'no_show')),
  note           TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  sale_id        INTEGER REFERENCES sales(id),
  total          BIGINT,
  shift_id       INTEGER REFERENCES shifts(id),
  created_by     INTEGER REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  checked_in_at  TIMESTAMPTZ,
  checked_out_at TIMESTAMPTZ,
  CHECK (departs_on > arrives_on)
);
CREATE INDEX IF NOT EXISTS idx_hotel_stays_room ON hotel_stays (room_id, status, arrives_on);
CREATE INDEX IF NOT EXISTS idx_hotel_stays_club ON hotel_stays (club_id, status, arrives_on);

ALTER TABLE sales ADD COLUMN IF NOT EXISTS stay_id INTEGER REFERENCES hotel_stays(id);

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
  FOREACH t IN ARRAY ARRAY['hotel_rooms', 'hotel_stays'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'club_isolation') THEN
        EXECUTE format(
          'CREATE POLICY club_isolation ON %I FOR ALL TO tillo_app
             USING (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
             WITH CHECK (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))', t);
      END IF;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO tillo_app', t);
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO tillo_app', t || '_id_seq');
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
        EXECUTE format('ALTER SEQUENCE public.%I OWNER TO tillo_app', t || '_id_seq');
      END IF;
    END IF;
  END LOOP;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
