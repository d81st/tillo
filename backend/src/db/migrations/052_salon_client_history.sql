-- История клиента салона: формула краски и фото.
-- Фото лежат в базе: отдельного файлового хранилища нет, а диск сервера при перезапуске пустой.

CREATE TABLE IF NOT EXISTS customer_color_notes (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  visit_id    INTEGER REFERENCES visits(id),
  formula     TEXT NOT NULL CHECK (char_length(formula) BETWEEN 1 AND 400),
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_customer_color_notes ON customer_color_notes (business_id, customer_id, created_at DESC);

CREATE TABLE IF NOT EXISTS customer_photos (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  visit_id    INTEGER REFERENCES visits(id),
  bytes       BYTEA NOT NULL CHECK (octet_length(bytes) BETWEEN 100 AND 500000),
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_customer_photos ON customer_photos (business_id, customer_id, created_at DESC);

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
  FOREACH t IN ARRAY ARRAY['customer_color_notes', 'customer_photos'] LOOP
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
