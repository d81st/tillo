-- 098: API для своего сайта или приложения клиента (учебник, глава 60; docs/BRANDED_SITES.md, этап 3).
-- api_keys — ключ бизнеса: в базе только хеш и последние знаки. Ключ работает от имени сотрудника, поэтому права, модули
--   и журнал у него те же, что у этого сотрудника на сайте. api_usage — сколько вызовов и отказов было за день.

CREATE TABLE IF NOT EXISTS api_keys (
  id           SERIAL PRIMARY KEY,
  business_id  INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE DEFAULT app_business_id(),
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  token_hash   TEXT NOT NULL UNIQUE,
  tail         TEXT NOT NULL,
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  last_ip      TEXT
);
CREATE INDEX IF NOT EXISTS idx_api_keys_business ON api_keys (business_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys (user_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_created_by ON api_keys (created_by);

CREATE TABLE IF NOT EXISTS api_usage (
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE DEFAULT app_business_id(),
  key_id      INTEGER NOT NULL REFERENCES api_keys(id) ON DELETE CASCADE,
  day         DATE NOT NULL,
  calls       INTEGER NOT NULL DEFAULT 0,
  errors      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key_id, day)
);
CREATE INDEX IF NOT EXISTS idx_api_usage_business ON api_usage (business_id);

DO $$
DECLARE
  granted boolean := false;
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['api_keys', 'api_usage'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
      granted := true;
    END IF;
    FOREACH t IN ARRAY ARRAY['api_keys', 'api_usage'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'business_isolation') THEN
        EXECUTE format('CREATE POLICY business_isolation ON %I FOR ALL TO tillo_app
          USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
          WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))', t);
      END IF;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO tillo_app', t);
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
      END IF;
    END LOOP;
    IF granted THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
    END IF;
  END IF;
END $$;
