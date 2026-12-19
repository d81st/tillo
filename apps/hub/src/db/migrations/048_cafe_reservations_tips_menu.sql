-- 048: кафе — бронь столов, чаевые официантам, QR-меню.
-- • cafe_reservations — бронь стола: гость (клиент из справочника), сколько человек, когда и на сколько,
--   статус booked → arrived (открыт заказ) / cancelled / no_show.
-- • Чаевые — платёж payments.source = 'tip' к чеку заказа: деньги в кассе, но не выручка заведения.
--   Официанту выдают наличными из кассы — cash_movements (изъятие) с tip_user_id; сколько ещё должны — считается.
-- • business_settings.menu_token — секретная часть адреса QR-меню (/m/<код>); меню видно без входа.

CREATE TABLE IF NOT EXISTS cafe_reservations (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  table_id      INTEGER REFERENCES cafe_tables(id),
  customer_id   INTEGER NOT NULL REFERENCES customers(id),
  guests        INTEGER NOT NULL DEFAULT 2 CHECK (guests BETWEEN 1 AND 100),
  starts_at     TIMESTAMPTZ NOT NULL,
  minutes       INTEGER NOT NULL DEFAULT 120 CHECK (minutes BETWEEN 30 AND 720),
  note          TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  status        TEXT NOT NULL DEFAULT 'booked' CHECK (status IN ('booked', 'arrived', 'cancelled', 'no_show')),
  order_id      INTEGER REFERENCES cafe_orders(id),
  cancel_reason TEXT NOT NULL DEFAULT '' CHECK (char_length(cancel_reason) <= 200),
  created_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_by     INTEGER REFERENCES users(id),
  closed_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_cafe_reservations_day ON cafe_reservations (business_id, starts_at);

ALTER TABLE cafe_orders ADD COLUMN IF NOT EXISTS tip_amount BIGINT NOT NULL DEFAULT 0 CHECK (tip_amount >= 0);

ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_source_check;
ALTER TABLE payments ADD CONSTRAINT payments_source_check CHECK (source IN ('session', 'sale', 'debt', 'visit', 'stay', 'membership', 'tournament', 'tip'));

ALTER TABLE cash_movements ADD COLUMN IF NOT EXISTS tip_user_id INTEGER REFERENCES users(id);
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS menu_token TEXT UNIQUE;

DO $$
DECLARE
  granted boolean := false;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app')
     AND NOT pg_has_role(current_user, 'tillo_app', 'SET')
     AND current_user <> 'tillo_app' THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
    granted := true;
  END IF;
  ALTER TABLE cafe_reservations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE cafe_reservations FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cafe_reservations' AND policyname = 'business_isolation') THEN
      CREATE POLICY business_isolation ON cafe_reservations FOR ALL TO tillo_app
        USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
        WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE ON cafe_reservations TO tillo_app;
    GRANT USAGE, SELECT ON SEQUENCE cafe_reservations_id_seq TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'cafe_reservations') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.cafe_reservations OWNER TO tillo_app;
    END IF;
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
