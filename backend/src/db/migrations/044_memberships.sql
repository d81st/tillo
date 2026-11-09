-- 044: абонементы — предоплаченные часы на клиенте («купил 10 часов, тратит частями»).
-- • membership_plans — что продаём: 10 часов за 250 000, срок 30 дней, можно только для одной зоны (PlayStation).
-- • customer_memberships — проданный абонемент клиента: сколько минут осталось и до какого числа.
--   Деньги при продаже — предоплата (payments.source = 'membership'): в кассе сразу, в выручке — когда сыграны.
-- • sessions.membership_* — сколько минут и на какую сумму сессия оплачена абонементом.
--   Выручка сессии та же (amount_final), а способ оплаты — 'membership' (или 'mixed' вместе с деньгами).

CREATE TABLE IF NOT EXISTS membership_plans (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  minutes     INTEGER NOT NULL CHECK (minutes BETWEEN 30 AND 100000),
  price       BIGINT NOT NULL CHECK (price BETWEEN 0 AND 1000000000),
  -- Срок действия с дня продажи; NULL — бессрочно
  valid_days  INTEGER CHECK (valid_days IS NULL OR valid_days BETWEEN 1 AND 3650),
  -- Только для точек этой зоны ('' — любые точки)
  zone        TEXT NOT NULL DEFAULT '' CHECK (char_length(zone) <= 40),
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_membership_plans_business ON membership_plans (business_id, sort_order);

CREATE TABLE IF NOT EXISTS customer_memberships (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  customer_id   INTEGER NOT NULL REFERENCES customers(id),
  plan_id       INTEGER REFERENCES membership_plans(id),
  -- Снимок условий на момент продажи: тариф потом могут поменять
  name          TEXT NOT NULL,
  minutes_total INTEGER NOT NULL CHECK (minutes_total > 0),
  minutes_left  INTEGER NOT NULL CHECK (minutes_left >= 0),
  price         BIGINT NOT NULL CHECK (price >= 0),
  zone          TEXT NOT NULL DEFAULT '',
  expires_at    TIMESTAMPTZ,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  shift_id      INTEGER REFERENCES shifts(id),
  sold_by       INTEGER REFERENCES users(id),
  sold_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_by  INTEGER REFERENCES users(id),
  cancelled_at  TIMESTAMPTZ,
  cancel_reason TEXT NOT NULL DEFAULT '' CHECK (char_length(cancel_reason) <= 200),
  refund_amount BIGINT NOT NULL DEFAULT 0 CHECK (refund_amount >= 0)
);
CREATE INDEX IF NOT EXISTS idx_customer_memberships_business ON customer_memberships (business_id, customer_id, status);

ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS membership_id INTEGER REFERENCES customer_memberships(id),
  ADD COLUMN IF NOT EXISTS membership_minutes INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS membership_amount BIGINT NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS idx_sessions_membership ON sessions (membership_id) WHERE membership_id IS NOT NULL;

ALTER TABLE payments ADD COLUMN IF NOT EXISTS membership_id INTEGER REFERENCES customer_memberships(id);
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_source_check;
ALTER TABLE payments ADD CONSTRAINT payments_source_check CHECK (source IN ('session', 'sale', 'debt', 'visit', 'stay', 'membership'));

ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_payment_method_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_payment_method_check
  CHECK (payment_method IN ('cash', 'card', 'transfer', 'debt', 'mixed', 'membership'));
-- Снеки сессии получают способ оплаты сессии — бывает и «абонемент» (бар закрыт скидкой или предоплатой)
ALTER TABLE sales DROP CONSTRAINT IF EXISTS sales_payment_method_check;
ALTER TABLE sales ADD CONSTRAINT sales_payment_method_check
  CHECK (payment_method IN ('cash', 'card', 'transfer', 'debt', 'mixed', 'membership'));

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
  FOREACH t IN ARRAY ARRAY['membership_plans', 'customer_memberships'] LOOP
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
