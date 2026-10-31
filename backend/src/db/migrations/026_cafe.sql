-- Кафе: зал со столами, заказы, экран кухни. Всё работает на телефонах; терминал официанта и экран кухни
-- позже станут теми же «входами» в эти же заказы.
-- • Меню — обычные товары (products): цена, себестоимость, остаток для того, что считают штуками.
-- • Заказ на стол или с собой копит позиции; «На кухню» отправляет новые позиции повару.
-- • Позиция: new (ещё у официанта) → sent (на кухне) → cooking → ready → served; отмена — с причиной.
-- • Оплата заказа превращается в обычную продажу (sales + sale_items): касса смены, склад и отчёты — как у продаж.
-- • Роли: официант (заказы) и повар (экран кухни).

ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_industry_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_industry_check
  CHECK (industry IN ('game_club', 'billiard', 'salon', 'shop', 'cafe'));

ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_modules_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_modules_check
  CHECK (modules <@ ARRAY['stations', 'bar', 'shifts', 'expenses', 'bookings', 'debts', 'telegram', 'salon', 'cafe']::text[]);

ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('superadmin', 'owner', 'admin', 'operator', 'master', 'waiter', 'cook'));

CREATE TABLE IF NOT EXISTS cafe_tables (
  id          SERIAL PRIMARY KEY,
  club_id     INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  zone        TEXT NOT NULL DEFAULT '' CHECK (char_length(zone) <= 40),
  seats       INTEGER NOT NULL DEFAULT 4 CHECK (seats BETWEEN 1 AND 100),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cafe_tables_club ON cafe_tables (club_id, sort_order);

CREATE TABLE IF NOT EXISTS cafe_orders (
  id           SERIAL PRIMARY KEY,
  club_id      INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  -- Пусто — заказ с собой
  table_id     INTEGER REFERENCES cafe_tables(id),
  status       TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'cancelled')),
  guests       INTEGER NOT NULL DEFAULT 0 CHECK (guests BETWEEN 0 AND 100),
  label        TEXT NOT NULL DEFAULT '' CHECK (char_length(label) <= 60),
  note         TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  waiter_id    INTEGER REFERENCES users(id),
  opened_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at    TIMESTAMPTZ,
  closed_by    INTEGER REFERENCES users(id),
  total        BIGINT,
  sale_id      INTEGER REFERENCES sales(id),
  cancel_reason TEXT NOT NULL DEFAULT ''
);
-- На столе одновременно один открытый заказ
CREATE UNIQUE INDEX IF NOT EXISTS uniq_cafe_open_table ON cafe_orders (table_id) WHERE status = 'open' AND table_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_cafe_orders_club ON cafe_orders (club_id, status, opened_at);

CREATE TABLE IF NOT EXISTS cafe_order_items (
  id           SERIAL PRIMARY KEY,
  club_id      INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  order_id     INTEGER NOT NULL REFERENCES cafe_orders(id) ON DELETE CASCADE,
  product_id   INTEGER NOT NULL REFERENCES products(id),
  name         TEXT NOT NULL,
  -- Цена на момент заказа
  price        INTEGER NOT NULL CHECK (price >= 0),
  qty          INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 99),
  note         TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 120),
  status       TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'sent', 'cooking', 'ready', 'served', 'cancelled')),
  cancel_reason TEXT NOT NULL DEFAULT '',
  created_by   INTEGER REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  sent_at      TIMESTAMPTZ,
  cooking_at   TIMESTAMPTZ,
  ready_at     TIMESTAMPTZ,
  served_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_cafe_items_order ON cafe_order_items (order_id);
CREATE INDEX IF NOT EXISTS idx_cafe_items_kitchen ON cafe_order_items (club_id, status) WHERE status IN ('sent', 'cooking', 'ready');

ALTER TABLE sales ADD COLUMN IF NOT EXISTS order_id INTEGER REFERENCES cafe_orders(id);

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['cafe_tables', 'cafe_orders', 'cafe_order_items'] LOOP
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
  -- Позицию, которую ещё не отправили на кухню, официант может убрать совсем
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gameclub_app') THEN
    GRANT DELETE ON cafe_order_items TO gameclub_app;
  END IF;
END $$;
