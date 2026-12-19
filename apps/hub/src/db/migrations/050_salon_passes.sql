-- Абонемент салона: несколько визитов за деньги вперёд.
-- Продажа — предоплата в кассу (payments.source = 'membership').
-- Выручка за услугу появляется, когда визит оплачен и с абонемента списано посещение.

CREATE TABLE IF NOT EXISTS salon_pass_plans (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  visits      INTEGER NOT NULL CHECK (visits BETWEEN 1 AND 200),
  price       BIGINT NOT NULL CHECK (price BETWEEN 0 AND 1000000000),
  valid_days  INTEGER CHECK (valid_days IS NULL OR valid_days BETWEEN 1 AND 3650),
  -- Пусто — любые услуги салона. Иначе абонемент списывается только на эту услугу.
  service_id  INTEGER REFERENCES services(id),
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_salon_pass_plans_business ON salon_pass_plans (business_id, sort_order);

CREATE TABLE IF NOT EXISTS customer_salon_passes (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  customer_id   INTEGER NOT NULL REFERENCES customers(id),
  plan_id       INTEGER REFERENCES salon_pass_plans(id),
  service_id    INTEGER REFERENCES services(id),
  name          TEXT NOT NULL,
  visits_total  INTEGER NOT NULL CHECK (visits_total > 0),
  visits_left   INTEGER NOT NULL CHECK (visits_left >= 0),
  price         BIGINT NOT NULL CHECK (price >= 0),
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
CREATE INDEX IF NOT EXISTS idx_customer_salon_passes ON customer_salon_passes (business_id, customer_id, status);

ALTER TABLE visits
  ADD COLUMN IF NOT EXISTS salon_pass_id INTEGER REFERENCES customer_salon_passes(id),
  ADD COLUMN IF NOT EXISTS pass_amount BIGINT NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS salon_pass_id INTEGER REFERENCES customer_salon_passes(id);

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
  FOREACH t IN ARRAY ARRAY['salon_pass_plans', 'customer_salon_passes'] LOOP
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
