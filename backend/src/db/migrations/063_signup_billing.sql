-- 063: самостоятельная регистрация бизнеса, пробный период и подписка.
-- • platform_settings — одна строка настроек платформы: открыта ли регистрация, длина пробного периода,
--   сколько дней после окончания подписки бизнес ещё работает, как оплатить.
-- • billing_plans — тарифы подписки (название и цена за месяц), ведёт администратор системы.
-- • billing_payments — принятые оплаты подписки: история у бизнеса и у администратора системы.
-- • У бизнеса: до какого дня пробный период и оплата, «без ограничения» (свои и партнёрские бизнесы),
--   тариф, кто зарегистрировал и телефон для связи.
-- • Все три таблицы — общие для платформы: роль приложения видит их только в системном режиме,
--   бизнесу сервер отдаёт только его строки.

CREATE TABLE IF NOT EXISTS platform_settings (
  id           SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  signup_open  BOOLEAN NOT NULL DEFAULT FALSE,
  trial_days   INTEGER NOT NULL DEFAULT 14 CHECK (trial_days BETWEEN 1 AND 90),
  grace_days   INTEGER NOT NULL DEFAULT 3 CHECK (grace_days BETWEEN 0 AND 30),
  pay_contact  TEXT NOT NULL DEFAULT '' CHECK (char_length(pay_contact) <= 300),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS billing_plans (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  price        BIGINT NOT NULL CHECK (price >= 0),
  description  TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 300),
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order   INTEGER NOT NULL DEFAULT 0,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Бизнесы, которые уже есть, работают без ограничения: значение по умолчанию TRUE получают только они,
-- дальше новым бизнесам — FALSE и пробный период (запасной срок — 14 дней, сервер ставит срок из настроек)
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS billing_free BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE businesses ALTER COLUMN billing_free SET DEFAULT FALSE;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS trial_until TIMESTAMPTZ;
ALTER TABLE businesses ALTER COLUMN trial_until SET DEFAULT (now() + interval '14 days');
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS paid_until TIMESTAMPTZ;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS plan_id INTEGER REFERENCES billing_plans(id) ON DELETE SET NULL;
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS signup_source TEXT NOT NULL DEFAULT 'platform'
  CHECK (signup_source IN ('platform', 'self', 'owner'));
ALTER TABLE businesses ADD COLUMN IF NOT EXISTS contact_phone TEXT NOT NULL DEFAULT '';

CREATE TABLE IF NOT EXISTS billing_payments (
  id           SERIAL PRIMARY KEY,
  business_id  INTEGER NOT NULL REFERENCES businesses(id),
  plan_id      INTEGER REFERENCES billing_plans(id) ON DELETE SET NULL,
  plan_name    TEXT NOT NULL DEFAULT '',
  months       INTEGER NOT NULL CHECK (months BETWEEN 1 AND 36),
  amount       BIGINT NOT NULL CHECK (amount >= 0),
  period_from  TIMESTAMPTZ NOT NULL,
  period_to    TIMESTAMPTZ NOT NULL,
  note         TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_by   INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_billing_payments_business ON billing_payments (business_id, created_at DESC);

DO $$
DECLARE
  granted boolean := false;
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['platform_settings', 'billing_plans', 'billing_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
      granted := true;
    END IF;
    FOREACH t IN ARRAY ARRAY['platform_settings', 'billing_plans', 'billing_payments'] LOOP
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'system_only') THEN
        EXECUTE format('CREATE POLICY system_only ON %I FOR ALL TO tillo_app USING ((SELECT app_bypass())) WITH CHECK ((SELECT app_bypass()))', t);
      END IF;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO tillo_app', t);
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
      END IF;
    END LOOP;
    GRANT USAGE, SELECT ON SEQUENCE billing_plans_id_seq TO tillo_app;
    GRANT USAGE, SELECT ON SEQUENCE billing_payments_id_seq TO tillo_app;
    IF granted THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
    END IF;
  END IF;
END $$;

-- Строка настроек одна; вставляем в системном режиме — иначе RLS её не пропустит.
SELECT set_config('app.bypass', 'on', true);
INSERT INTO platform_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
SELECT set_config('app.bypass', 'off', true);
