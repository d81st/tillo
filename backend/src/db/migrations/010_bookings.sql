-- 010: бронирование точек (модуль «Бронирование», работает вместе с «Точками»).
-- Бронь: клиент + точка + время. Статусы: booked (ждём), arrived (пришёл — стала сессией),
-- cancelled (отменена с причиной), no_show (не пришёл). Две ожидаемые брони одной точки
-- не могут пересекаться по времени — это гарантирует сама база (ограничение-исключение).

-- Для ограничения «одна точка — одно время» нужен btree_gist (на Supabase — в схеме extensions)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'extensions') THEN
    CREATE EXTENSION IF NOT EXISTS btree_gist WITH SCHEMA extensions;
  ELSE
    CREATE EXTENSION IF NOT EXISTS btree_gist;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS bookings (
  id             SERIAL PRIMARY KEY,
  club_id        INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  station_id     INTEGER NOT NULL REFERENCES stations(id),
  customer_id    INTEGER NOT NULL REFERENCES customers(id),
  starts_at      TIMESTAMPTZ NOT NULL,
  ends_at        TIMESTAMPTZ NOT NULL,
  status         TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'arrived', 'cancelled', 'no_show')),
  players_count  INTEGER CHECK (players_count BETWEEN 1 AND 20),
  note           TEXT NOT NULL DEFAULT '',
  session_id     INTEGER REFERENCES sessions(id),
  created_by     INTEGER REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at      TIMESTAMPTZ,
  closed_by      INTEGER REFERENCES users(id),
  cancel_reason  TEXT NOT NULL DEFAULT '',
  CONSTRAINT bookings_time_check CHECK (ends_at > starts_at),
  CONSTRAINT bookings_no_overlap EXCLUDE USING gist (
    station_id WITH =,
    tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (status = 'booked')
);
CREATE INDEX IF NOT EXISTS idx_bookings_club_time ON bookings (club_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_bookings_customer ON bookings (customer_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_bookings_session ON bookings (session_id);

-- ============ Настройки клуба для броней ============
-- Через сколько минут после начала бронь «опаздывает» и когда она становится «не пришёл»,
-- на сколько дней вперёд можно бронировать
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS booking_grace_min INTEGER NOT NULL DEFAULT 15;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS booking_noshow_min INTEGER NOT NULL DEFAULT 30;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS booking_days_ahead INTEGER NOT NULL DEFAULT 30;

-- Новый модуль «bookings» в списке допустимых
ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_modules_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_modules_check
  CHECK (modules <@ ARRAY['stations', 'bar', 'shifts', 'expenses', 'bookings']::text[]);

-- ============ Доступ роли приложения и изоляция клубов ============
ALTER TABLE bookings ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gameclub_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'bookings' AND policyname = 'club_isolation') THEN
      CREATE POLICY club_isolation ON bookings FOR ALL TO gameclub_app
        USING (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
        WITH CHECK (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()));
    END IF;
    -- Брони не удаляются: отменённые и неявки остаются в истории клиента
    GRANT SELECT, INSERT, UPDATE ON bookings TO gameclub_app;
    -- Права по умолчанию (как на Supabase) могли выдать удаление — забираем явно
    REVOKE DELETE, TRUNCATE ON bookings FROM gameclub_app;
    GRANT USAGE, SELECT ON SEQUENCE bookings_id_seq TO gameclub_app;
  END IF;
END $$;
