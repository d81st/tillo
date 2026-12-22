-- 094: вход в два шага с кодом в Telegram и напоминания о подписке (учебник, глава 33).
-- • owner_telegram.login_code — владелец (управляющий) включил вход с кодом: после пароля бот присылает 6 цифр.
-- • login_codes — выданные коды: в базе только хеши кода и билета, 5 минут, не больше 5 попыток.
-- • subscription_reminders — какие напоминания о подписке уже ушли: каждое — один раз на каждый срок окончания.
-- Обе таблицы общие для всех бизнесов: роль приложения видит их только в системном режиме.

ALTER TABLE owner_telegram ADD COLUMN IF NOT EXISTS login_code BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS login_codes (
  -- sha256 билета, который получил браузер после верного пароля
  ticket_hash  TEXT PRIMARY KEY,
  -- Короткий номер для кнопки «Это не я» в Telegram (сам билет в бот не уходит)
  button_id    TEXT NOT NULL UNIQUE,
  account_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  member_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chat_id      TEXT NOT NULL,
  code_hash    TEXT NOT NULL,
  attempts     INTEGER NOT NULL DEFAULT 0,
  expires_at   TIMESTAMPTZ NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_codes_account_idx ON login_codes (account_id);

CREATE TABLE IF NOT EXISTS subscription_reminders (
  business_id  INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  -- Конец периода, о котором напоминали: продлили — новый срок, напоминания снова
  until        DATE NOT NULL,
  -- d3 — за 3 дня, d1 — за день, grace — закончилась (льготные дни), expired — только просмотр
  stage        TEXT NOT NULL CHECK (stage IN ('d3', 'd1', 'grace', 'expired')),
  sent_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, until, stage)
);

DO $$
DECLARE
  granted boolean := false;
  t text;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
      granted := true;
    END IF;
    FOREACH t IN ARRAY ARRAY['login_codes', 'subscription_reminders'] LOOP
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'system_only') THEN
        EXECUTE format('CREATE POLICY system_only ON %I FOR ALL TO tillo_app USING ((SELECT app_bypass())) WITH CHECK ((SELECT app_bypass()))', t);
      END IF;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO tillo_app', t);
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
      END IF;
    END LOOP;
    IF granted THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
    END IF;
  ELSE
    -- Без роли приложения (пробная база): защита строк всё равно включена
    ALTER TABLE login_codes ENABLE ROW LEVEL SECURITY;
    ALTER TABLE subscription_reminders ENABLE ROW LEVEL SECURITY;
  END IF;
END $$;
