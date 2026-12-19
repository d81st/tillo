-- 047: устройства кассы — планшеты и компьютеры, подключённые к бизнесу кодом из CRM.
-- • cash_devices — устройство: название, ключ (хранится только хеш), одноразовый 6-значный код подключения
--   (15 минут), когда и кто на нём работал, отключено ли.
-- • refresh_tokens.device_id — вход сотрудника привязан к устройству: отключили устройство — вход закрылся.
-- • business_settings.devices_only — сотрудники смены (кассир, мастер, официант, повар) входят только
--   с подключённых устройств; владелец и администратор — откуда угодно.

CREATE TABLE IF NOT EXISTS cash_devices (
  id             SERIAL PRIMARY KEY,
  business_id    INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  name           TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  token_hash     TEXT UNIQUE,
  pair_code_hash TEXT,
  pair_expires   TIMESTAMPTZ,
  paired_at      TIMESTAMPTZ,
  last_seen_at   TIMESTAMPTZ,
  last_user_id   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_agent     TEXT NOT NULL DEFAULT '',
  revoked_at     TIMESTAMPTZ,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cash_devices_business ON cash_devices (business_id);
-- Действующий код подключения уникален по всей системе: по коду находим бизнес
CREATE UNIQUE INDEX IF NOT EXISTS uq_cash_devices_pair_code ON cash_devices (pair_code_hash) WHERE pair_code_hash IS NOT NULL;

ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS device_id INTEGER REFERENCES cash_devices(id) ON DELETE SET NULL;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS devices_only BOOLEAN NOT NULL DEFAULT FALSE;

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
  ALTER TABLE cash_devices ENABLE ROW LEVEL SECURITY;
  ALTER TABLE cash_devices FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cash_devices' AND policyname = 'business_isolation') THEN
      CREATE POLICY business_isolation ON cash_devices FOR ALL TO tillo_app
        USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
        WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE ON cash_devices TO tillo_app;
    GRANT USAGE, SELECT ON SEQUENCE cash_devices_id_seq TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'cash_devices') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.cash_devices OWNER TO tillo_app;
    END IF;
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
