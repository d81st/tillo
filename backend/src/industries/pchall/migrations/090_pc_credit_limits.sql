-- 090: постоплата в ПК-зале по уровню доверия клиента.
-- Гость ПК-зала связан с клиентом сайта по телефону (pc_guests.customer_id); уровень клиента считают баллы доверия
-- (core/trust). Здесь владелец задаёт, сколько в долг можно давать на каждом уровне. limits — массив {level, limit}:
-- level — название уровня из настроек баллов доверия, limit — сумма в сумах (0 — долг не даём). Нет строки — постоплата выключена.
CREATE TABLE IF NOT EXISTS pc_credit_limits (
  business_id  INTEGER PRIMARY KEY REFERENCES businesses(id) DEFAULT app_business_id(),
  limits       JSONB NOT NULL DEFAULT '[]',
  updated_by   INTEGER REFERENCES users(id),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pc_credit_limits_updated_by ON pc_credit_limits (updated_by);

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
  ALTER TABLE pc_credit_limits ENABLE ROW LEVEL SECURITY;
  ALTER TABLE pc_credit_limits FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'pc_credit_limits' AND policyname = 'business_isolation') THEN
      CREATE POLICY business_isolation ON pc_credit_limits FOR ALL TO tillo_app
        USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
        WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE ON pc_credit_limits TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'pc_credit_limits') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.pc_credit_limits OWNER TO tillo_app;
    END IF;
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
