-- Отрасль бизнеса и первая новая отрасль — салон / парикмахерская.
-- • business_settings.industry: игровой клуб, бильярд, салон (подписи на экране и стартовые модули).
-- • Модуль «Салон»: услуги (цена, длительность, процент мастеру), мастера (сотрудники с отметкой «мастер»),
--   визиты — запись по времени к мастеру и живая очередь; оплата визита идёт через общую кассу смены.
-- • Роль «Мастер»: работает со своего телефона — свои записи, «начал / закончил», свой заработок.

ALTER TABLE business_settings
  ADD COLUMN IF NOT EXISTS industry TEXT NOT NULL DEFAULT 'game_club'
    CHECK (industry IN ('game_club', 'billiard', 'salon'));

ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_modules_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_modules_check
  CHECK (modules <@ ARRAY['stations', 'bar', 'shifts', 'expenses', 'bookings', 'debts', 'telegram', 'salon']::text[]);

-- Мастер — отдельная роль; администратор или кассир тоже может быть мастером (is_master)
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('superadmin', 'owner', 'admin', 'operator', 'master'));
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_master BOOLEAN NOT NULL DEFAULT FALSE,
  -- Процент мастеру от услуги по умолчанию (у услуги может быть свой)
  ADD COLUMN IF NOT EXISTS commission_pct NUMERIC(5, 2) NOT NULL DEFAULT 0 CHECK (commission_pct BETWEEN 0 AND 100);

CREATE TABLE IF NOT EXISTS services (
  id             SERIAL PRIMARY KEY,
  club_id        INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  name           TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  category       TEXT NOT NULL DEFAULT '' CHECK (char_length(category) <= 40),
  price          INTEGER NOT NULL CHECK (price >= 0),
  duration_min   INTEGER NOT NULL DEFAULT 30 CHECK (duration_min BETWEEN 5 AND 600),
  -- Свой процент мастеру за эту услугу; NULL — процент мастера
  commission_pct NUMERIC(5, 2) CHECK (commission_pct BETWEEN 0 AND 100),
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_services_club ON services (club_id, sort_order);

CREATE TABLE IF NOT EXISTS visits (
  id              SERIAL PRIMARY KEY,
  club_id         INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  customer_id     INTEGER REFERENCES customers(id),
  customer_name   TEXT NOT NULL DEFAULT '' CHECK (char_length(customer_name) <= 80),
  -- Мастер; в живой очереди может быть пусто — «к первому свободному»
  master_id       INTEGER REFERENCES users(id),
  -- booked — запись на время; waiting — в живой очереди; in_service — у мастера;
  -- finished — мастер закончил, клиент идёт платить; done — оплачен
  status          TEXT NOT NULL CHECK (status IN ('booked', 'waiting', 'in_service', 'finished', 'done', 'cancelled', 'no_show')),
  starts_at       TIMESTAMPTZ,
  ends_at         TIMESTAMPTZ,
  queued_at       TIMESTAMPTZ,
  started_at      TIMESTAMPTZ,
  finished_at     TIMESTAMPTZ,
  note            TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  cancel_reason   TEXT NOT NULL DEFAULT '',
  services_amount INTEGER NOT NULL DEFAULT 0,
  products_amount INTEGER NOT NULL DEFAULT 0,
  discount_amount INTEGER NOT NULL DEFAULT 0,
  discount_reason TEXT NOT NULL DEFAULT '',
  total_due       INTEGER,
  debt_amount     INTEGER NOT NULL DEFAULT 0,
  payment_method  TEXT,
  commission_amount INTEGER NOT NULL DEFAULT 0,
  shift_id        INTEGER REFERENCES shifts(id),
  created_by      INTEGER REFERENCES users(id),
  closed_by       INTEGER REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT visits_time_check CHECK (starts_at IS NULL OR ends_at > starts_at),
  CONSTRAINT visits_booking_time CHECK (status <> 'booked' OR (starts_at IS NOT NULL AND master_id IS NOT NULL)),
  -- Два клиента на одно время к одному мастеру не записать
  CONSTRAINT visits_no_overlap EXCLUDE USING gist (
    master_id WITH =,
    tstzrange(starts_at, ends_at) WITH &&
  ) WHERE (status = 'booked')
);
CREATE INDEX IF NOT EXISTS idx_visits_club_day ON visits (club_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_visits_club_status ON visits (club_id, status);
CREATE INDEX IF NOT EXISTS idx_visits_master ON visits (master_id, finished_at);
CREATE INDEX IF NOT EXISTS idx_visits_shift ON visits (shift_id);

CREATE TABLE IF NOT EXISTS visit_items (
  id                SERIAL PRIMARY KEY,
  club_id           INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  visit_id          INTEGER NOT NULL REFERENCES visits(id) ON DELETE CASCADE,
  service_id        INTEGER REFERENCES services(id),
  name              TEXT NOT NULL,
  price             INTEGER NOT NULL CHECK (price >= 0),
  qty               INTEGER NOT NULL DEFAULT 1 CHECK (qty BETWEEN 1 AND 20),
  duration_min      INTEGER NOT NULL DEFAULT 0,
  -- Заполняются при оплате визита: кто сделал и сколько ему причитается
  master_id         INTEGER REFERENCES users(id),
  commission_pct    NUMERIC(5, 2),
  commission_amount INTEGER
);
CREATE INDEX IF NOT EXISTS idx_visit_items_visit ON visit_items (visit_id);
CREATE INDEX IF NOT EXISTS idx_visit_items_master ON visit_items (master_id);

-- Товары в чеке визита — обычные продажи бара/склада, оплачиваются вместе с визитом
ALTER TABLE sales ADD COLUMN IF NOT EXISTS visit_id INTEGER REFERENCES visits(id);
CREATE INDEX IF NOT EXISTS idx_sales_visit ON sales (visit_id);

-- Оплата и долг за визит — в общем журнале платежей и долгов
ALTER TABLE payments ADD COLUMN IF NOT EXISTS visit_id INTEGER REFERENCES visits(id);
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_source_check;
ALTER TABLE payments ADD CONSTRAINT payments_source_check CHECK (source IN ('session', 'sale', 'debt', 'visit'));
ALTER TABLE debts ADD COLUMN IF NOT EXISTS visit_id INTEGER REFERENCES visits(id);
ALTER TABLE debts DROP CONSTRAINT IF EXISTS debts_source_check;
ALTER TABLE debts ADD CONSTRAINT debts_source_check CHECK (source IN ('manual', 'session', 'sale', 'visit'));

-- Изоляция клубов и права роли приложения
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['services', 'visits', 'visit_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gameclub_app') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'club_isolation') THEN
        EXECUTE format(
          'CREATE POLICY club_isolation ON %I FOR ALL TO gameclub_app
             USING (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
             WITH CHECK (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))', t);
      END IF;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO gameclub_app', t);
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO gameclub_app', t || '_id_seq');
    END IF;
  END LOOP;
  -- Позиции визита меняются, пока визит не оплачен: удаление услуги из визита
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gameclub_app') THEN
    GRANT DELETE ON visit_items TO gameclub_app;
  END IF;
END $$;
