-- 069: уведомление владельцу в Telegram, если сессия идёт слишком долго (её, похоже, забыли закрыть).
-- 13.11 сессию на PS 5 закрыли через 46 часов, и в кассу ушло 1 399 500 сум; уведомление ловит такое в тот же вечер.
-- • owner_telegram.long_hours — через сколько часов предупреждать (0 — не предупреждать);
-- • session_alerts — какие уведомления по какой сессии уже отправлены: каждое — один раз.
-- Рабочие таблицы (sessions и др.) не меняются.
ALTER TABLE owner_telegram ADD COLUMN IF NOT EXISTS long_hours INTEGER NOT NULL DEFAULT 6
  CHECK (long_hours = 0 OR long_hours BETWEEN 2 AND 24);

CREATE TABLE IF NOT EXISTS session_alerts (
  session_id INTEGER NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  account_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- long — прошло long_hours часов; day — идёт больше суток
  kind       TEXT NOT NULL CHECK (kind IN ('long', 'day')),
  sent_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, account_id, kind)
);
CREATE INDEX IF NOT EXISTS idx_session_alerts_account ON session_alerts (account_id);

ALTER TABLE session_alerts ENABLE ROW LEVEL SECURITY;
ALTER TABLE session_alerts FORCE ROW LEVEL SECURITY;
DO $$
DECLARE
  granted boolean := false;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
      granted := true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'session_alerts' AND policyname = 'system_only') THEN
      CREATE POLICY system_only ON session_alerts FOR ALL TO tillo_app
        USING ((SELECT app_bypass()))
        WITH CHECK ((SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON session_alerts TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'session_alerts') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.session_alerts OWNER TO tillo_app;
    END IF;
    IF granted THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
    END IF;
  END IF;
END $$;
