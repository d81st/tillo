-- 059: группы бизнесов одного владельца.
-- • По умолчанию каждый бизнес отдельный: свои клиенты, баллы, каталог и данные.
-- • business_groups — группа владельца (account_id — основная запись его аккаунта). Бизнес входит максимум
--   в одну группу (businesses.group_id). shares — какие общие функции включены; функция включается,
--   только если её поддерживают все бизнесы группы. Общий отчёт есть у любой группы и в shares не пишется.
-- • Таблица общая для всех бизнесов аккаунта: роль приложения видит её только в системном режиме,
--   сервер проверяет, что группа принадлежит аккаунту, который к ней обращается.

CREATE TABLE IF NOT EXISTS business_groups (
  id          SERIAL PRIMARY KEY,
  account_id  INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  shares      TEXT[] NOT NULL DEFAULT '{}' CHECK (shares <@ ARRAY['customers', 'loyalty', 'catalog']::text[]),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_business_groups_account ON business_groups (account_id);

ALTER TABLE businesses ADD COLUMN IF NOT EXISTS group_id INTEGER REFERENCES business_groups(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_businesses_group ON businesses (group_id) WHERE group_id IS NOT NULL;

DO $$
DECLARE
  granted boolean := false;
BEGIN
  ALTER TABLE business_groups ENABLE ROW LEVEL SECURITY;
  ALTER TABLE business_groups FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
      granted := true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'business_groups' AND policyname = 'system_only') THEN
      CREATE POLICY system_only ON business_groups FOR ALL TO tillo_app
        USING ((SELECT app_bypass()))
        WITH CHECK ((SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON business_groups TO tillo_app;
    GRANT USAGE, SELECT ON SEQUENCE business_groups_id_seq TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'business_groups') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.business_groups OWNER TO tillo_app;
    END IF;
    IF granted THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
    END IF;
  END IF;
END $$;
