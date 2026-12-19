-- Направления Tillo: интернет-магазин и доставка.
-- Магазин не заводит второй каталог: позиции берутся из общих товаров, оплата — в общую кассу, отчёт видит обычную продажу.
-- Доставка не заводит второй заказ: она ведёт те заказы магазина, которые владелец отправил курьеру.

ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_modules_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_modules_check
  CHECK (modules <@ ARRAY['stations', 'bar', 'shifts', 'expenses', 'bookings', 'debts', 'telegram', 'salon', 'cafe', 'shop', 'delivery']::text[]);

CREATE TABLE IF NOT EXISTS shop_orders (
  id              SERIAL PRIMARY KEY,
  club_id         INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  customer_id     INTEGER REFERENCES customers(id),
  customer_name   TEXT NOT NULL DEFAULT '' CHECK (char_length(customer_name) <= 80),
  phone           TEXT NOT NULL DEFAULT '' CHECK (char_length(phone) <= 30),
  status          TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'cancelled')),
  -- Самовывоз или доставка. Доставку принимает только включённый модуль «Доставка».
  fulfillment     TEXT NOT NULL DEFAULT 'pickup' CHECK (fulfillment IN ('pickup', 'delivery')),
  address         TEXT NOT NULL DEFAULT '' CHECK (char_length(address) <= 200),
  -- ready — ждёт курьера, out — у курьера, done — вручили. Для самовывоза пусто.
  delivery_status TEXT CHECK (delivery_status IN ('ready', 'out', 'done')),
  note            TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  total           BIGINT,
  sale_id         INTEGER REFERENCES sales(id),
  shift_id        INTEGER REFERENCES shifts(id),
  created_by      INTEGER REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at       TIMESTAMPTZ,
  cancel_reason   TEXT NOT NULL DEFAULT '' CHECK (char_length(cancel_reason) <= 200)
);
CREATE INDEX IF NOT EXISTS idx_shop_orders_club ON shop_orders (club_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_shop_orders_delivery ON shop_orders (club_id, delivery_status) WHERE fulfillment = 'delivery';

CREATE TABLE IF NOT EXISTS shop_order_items (
  id          SERIAL PRIMARY KEY,
  club_id     INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  order_id    INTEGER NOT NULL REFERENCES shop_orders(id) ON DELETE CASCADE,
  product_id  INTEGER NOT NULL REFERENCES products(id),
  name        TEXT NOT NULL,
  price       INTEGER NOT NULL CHECK (price >= 0),
  qty         INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 999),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_shop_order_items_order ON shop_order_items (order_id);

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
  FOREACH t IN ARRAY ARRAY['shop_orders', 'shop_order_items'] LOOP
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
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) <> 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
        EXECUTE format('ALTER SEQUENCE public.%I OWNER TO tillo_app', t || '_id_seq');
      END IF;
    END IF;
  END LOOP;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
