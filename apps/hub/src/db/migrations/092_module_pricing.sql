-- 092: подписка по модулям (шаг 9 плана платформы).
-- Цена бизнесу = цена ядра + цены включённых модулей (+ цена за единицу сверх включённых: для ПК-зала — за компьютер).
-- Год вперёд — столько месяцев в цене (по умолчанию 10: «год = 10 месяцев»). Модуль, включённый позже, первые дни бесплатен.
-- Цены ведёт администратор системы; пока цены не заданы (нули), бизнесам «сколько это стоит» не показывается.
-- Оплата и сроки по-прежнему на уровне бизнеса (paid_until): отключения отдельного модуля за неоплату нет.

ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS core_price BIGINT NOT NULL DEFAULT 0 CHECK (core_price >= 0);
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS year_months INTEGER NOT NULL DEFAULT 10 CHECK (year_months BETWEEN 1 AND 12);
ALTER TABLE platform_settings ADD COLUMN IF NOT EXISTS module_trial_days INTEGER NOT NULL DEFAULT 14 CHECK (module_trial_days BETWEEN 0 AND 90);

CREATE TABLE IF NOT EXISTS billing_module_prices (
  module          TEXT PRIMARY KEY CHECK (char_length(module) BETWEEN 1 AND 40),
  price           BIGINT NOT NULL DEFAULT 0 CHECK (price >= 0),
  unit_price      BIGINT NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  included_units  INTEGER NOT NULL DEFAULT 0 CHECK (included_units >= 0),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Когда модуль включён в бизнесе впервые: от этого дня считается его пробный срок
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS module_since JSONB NOT NULL DEFAULT '{}'::jsonb;

DO $$
DECLARE
  granted boolean := false;
BEGIN
  ALTER TABLE billing_module_prices ENABLE ROW LEVEL SECURITY;
  ALTER TABLE billing_module_prices FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
      granted := true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'billing_module_prices' AND policyname = 'system_only') THEN
      CREATE POLICY system_only ON billing_module_prices FOR ALL TO tillo_app USING ((SELECT app_bypass())) WITH CHECK ((SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON billing_module_prices TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'billing_module_prices') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.billing_module_prices OWNER TO tillo_app;
    END IF;
    IF granted THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
    END IF;
  END IF;
END $$;
