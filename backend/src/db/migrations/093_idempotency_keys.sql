-- 093: защита от двойной операции (ключ повтора, как Idempotency-Key у Stripe).
-- Экран прикладывает к изменяющему запросу случайный ключ. Сервер запоминает ключ и ответ успешной операции:
-- пришёл тот же запрос с тем же ключом (оборвалась связь, кассир нажал ещё раз) — отдаём сохранённый ответ,
-- второй раз продажа, оплата или расход не проводятся. Пока операция идёт, строка «в работе» (status IS NULL).
-- Ключ живёт сутки, потом строка удаляется.

CREATE TABLE IF NOT EXISTS idempotency_keys (
  business_id  INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  user_id      INTEGER NOT NULL REFERENCES users(id),
  key          TEXT NOT NULL CHECK (char_length(key) BETWEEN 8 AND 100),
  request_hash TEXT NOT NULL,
  status       SMALLINT,
  response     JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, user_id, key)
);

CREATE INDEX IF NOT EXISTS idempotency_keys_created_idx ON idempotency_keys (business_id, created_at);

DO $$
DECLARE
  granted boolean := false;
BEGIN
  ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
  ALTER TABLE idempotency_keys FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
      granted := true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'idempotency_keys' AND policyname = 'business_isolation') THEN
      CREATE POLICY business_isolation ON idempotency_keys FOR ALL TO tillo_app
        USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
        WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON idempotency_keys TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'idempotency_keys') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.idempotency_keys OWNER TO tillo_app;
    END IF;
    IF granted THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
    END IF;
  END IF;
END $$;
