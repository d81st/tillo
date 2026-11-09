-- 046: ПК-зал и итоги дня владельцу в Telegram.
-- • stations.specs — характеристики точки: «RTX 4070 · i7-13700 · 240 Гц» (для компьютеров клуба).
-- • owner_telegram — Telegram владельца или управляющего (на весь аккаунт, все его бизнесы):
--   привязка по одноразовой ссылке из приложения, каждый вечер — итоги дня по бизнесам.
--   Таблица общая для всех бизнесов: роль приложения видит её только в системном режиме (бот, рассылка).

ALTER TABLE stations ADD COLUMN IF NOT EXISTS specs TEXT NOT NULL DEFAULT '';
ALTER TABLE stations DROP CONSTRAINT IF EXISTS stations_specs_len;
ALTER TABLE stations ADD CONSTRAINT stations_specs_len CHECK (char_length(specs) <= 120);

CREATE TABLE IF NOT EXISTS owner_telegram (
  -- Основная запись аккаунта (users.id без account_id)
  account_id         INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  chat_id            TEXT UNIQUE,
  first_name         TEXT NOT NULL DEFAULT '',
  daily              BOOLEAN NOT NULL DEFAULT TRUE,
  daily_hour         INTEGER NOT NULL DEFAULT 23 CHECK (daily_hour BETWEEN 0 AND 23),
  last_daily_on      DATE,
  link_token         TEXT UNIQUE,
  link_token_expires TIMESTAMPTZ,
  linked_at          TIMESTAMPTZ,
  blocked_at         TIMESTAMPTZ
);

ALTER TABLE owner_telegram ENABLE ROW LEVEL SECURITY;
ALTER TABLE owner_telegram FORCE ROW LEVEL SECURITY;
DO $$
DECLARE
  granted boolean := false;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
      granted := true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'owner_telegram' AND policyname = 'system_only') THEN
      CREATE POLICY system_only ON owner_telegram FOR ALL TO tillo_app
        USING ((SELECT app_bypass()))
        WITH CHECK ((SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON owner_telegram TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'owner_telegram') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.owner_telegram OWNER TO tillo_app;
    END IF;
    IF granted THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
    END IF;
  END IF;
END $$;
