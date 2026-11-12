-- Основа под три будущих подключения. Деньги кассы от этих таблиц не меняются.
-- Лояльность — баллы клиента, пока программа выключена и нигде не начисляется.
-- Онлайн-оплата — заявка Click / Payme / Uzum, пока провайдер не подключён.
-- Фискальный чек — место для номера и ссылки, пока виртуальная касса не подключена.
-- ИКПУ — код товара и услуги для чека, его можно заполнить заранее.

ALTER TABLE products ADD COLUMN IF NOT EXISTS ikpu TEXT NOT NULL DEFAULT '' CHECK (char_length(ikpu) <= 17);
ALTER TABLE services ADD COLUMN IF NOT EXISTS ikpu TEXT NOT NULL DEFAULT '' CHECK (char_length(ikpu) <= 17);

CREATE TABLE IF NOT EXISTS foundation_config (
  business_id      INTEGER PRIMARY KEY REFERENCES businesses(id),
  loyalty_on       BOOLEAN NOT NULL DEFAULT FALSE,
  points_per       INTEGER NOT NULL DEFAULT 0 CHECK (points_per BETWEEN 0 AND 10000),
  online_provider  TEXT NOT NULL DEFAULT '' CHECK (online_provider IN ('', 'click', 'payme', 'uzum')),
  fiscal_provider  TEXT NOT NULL DEFAULT '' CHECK (char_length(fiscal_provider) <= 40)
);

CREATE TABLE IF NOT EXISTS loyalty_accounts (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  points      BIGINT NOT NULL DEFAULT 0,
  UNIQUE (business_id, customer_id)
);

CREATE TABLE IF NOT EXISTS loyalty_entries (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  delta       BIGINT NOT NULL,
  reason      TEXT NOT NULL DEFAULT '' CHECK (char_length(reason) <= 200),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_loyalty_entries_customer ON loyalty_entries (business_id, customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS online_payments (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  provider    TEXT NOT NULL CHECK (provider IN ('click', 'payme', 'uzum')),
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'failed', 'cancelled')),
  amount      BIGINT NOT NULL CHECK (amount > 0),
  external_id TEXT NOT NULL DEFAULT '',
  purpose     TEXT NOT NULL CHECK (purpose IN ('sale', 'session', 'visit', 'stay')),
  sale_id     INTEGER REFERENCES sales(id),
  session_id  INTEGER REFERENCES sessions(id),
  visit_id    INTEGER REFERENCES visits(id),
  stay_id     INTEGER REFERENCES hotel_stays(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS fiscal_receipts (
  id           SERIAL PRIMARY KEY,
  business_id  INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  status       TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'done', 'failed')),
  sale_id      INTEGER REFERENCES sales(id),
  session_id   INTEGER REFERENCES sessions(id),
  visit_id     INTEGER REFERENCES visits(id),
  stay_id      INTEGER REFERENCES hotel_stays(id),
  fiscal_sign  TEXT NOT NULL DEFAULT '',
  receipt_url  TEXT NOT NULL DEFAULT '',
  error        TEXT NOT NULL DEFAULT '' CHECK (char_length(error) <= 300),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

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
  FOREACH t IN ARRAY ARRAY['foundation_config', 'loyalty_accounts', 'loyalty_entries', 'online_payments', 'fiscal_receipts'] LOOP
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
      IF EXISTS (SELECT 1 FROM pg_class WHERE relkind = 'S' AND relname = t || '_id_seq') THEN
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO tillo_app', t || '_id_seq');
      END IF;
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
      END IF;
    END IF;
  END LOOP;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
