-- Ядро + модули, шаг 7: ПК-зал — подключаемый модуль «pchall» (облачная часть и приложение зала — один продукт).
-- • Модуль включается тем, кто уже пользуется ПК-залом: отрасль «ПК-клуб» или подключённая касса зала.
-- • Продажи бара из кассы зала: из какой кассы и под каким номером пришли, сколько оплачено с баланса гостя —
--   в таблице модуля pc_bar_sales, а не колонками в общей таблице продаж. В продаже остаётся общий признак
--   kept_by: чек ведёт касса модуля (на сайте его не удаляют и не возвращают — это делают в той кассе).
--   Старые колонки переименованы в legacy_* (данные остаются для сверки), код их не читает и не пишет.

-- Перенос по всем бизнесам сразу: системный режим (таблицы под FORCE ROW LEVEL SECURITY)
SELECT set_config('app.bypass', 'on', true);

ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_modules_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_modules_check
  CHECK (modules <@ ARRAY['stations', 'bar', 'shifts', 'expenses', 'bookings', 'debts', 'telegram', 'salon', 'cafe', 'shop', 'delivery', 'hotel', 'school', 'pchall']::text[]);

UPDATE business_settings s SET modules = array_append(s.modules, 'pchall')
 WHERE NOT ('pchall' = ANY(s.modules))
   AND (s.industry = 'pc_club' OR EXISTS (SELECT 1 FROM club_apps a WHERE a.business_id = s.business_id));

CREATE TABLE IF NOT EXISTS pc_bar_sales (
  sale_id      INTEGER PRIMARY KEY REFERENCES sales(id) ON DELETE CASCADE,
  business_id  INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  app_id       INTEGER NOT NULL REFERENCES club_apps(id),
  ext_id       TEXT NOT NULL,
  -- часть чека, оплаченная с баланса гостя (в сумму продажи не входит: деньги уже в выручке как пополнение)
  balance      BIGINT NOT NULL DEFAULT 0
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_pc_bar_sales_ext ON pc_bar_sales (business_id, ext_id);
CREATE INDEX IF NOT EXISTS idx_pc_bar_sales_app ON pc_bar_sales (app_id);

ALTER TABLE sales ADD COLUMN IF NOT EXISTS kept_by TEXT;
ALTER TABLE sales DROP CONSTRAINT IF EXISTS sales_kept_by_format;
ALTER TABLE sales ADD CONSTRAINT sales_kept_by_format CHECK (kept_by IS NULL OR kept_by ~ '^[a-z][a-z0-9_]{0,31}$');

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'sales' AND column_name = 'pc_app_id') THEN
    INSERT INTO pc_bar_sales (sale_id, business_id, app_id, ext_id, balance)
    SELECT id, business_id, pc_app_id, COALESCE(pc_ext_id, 'sale-' || id), pc_balance FROM sales WHERE pc_app_id IS NOT NULL
    ON CONFLICT (sale_id) DO NOTHING;
    UPDATE sales SET kept_by = 'pchall' WHERE pc_app_id IS NOT NULL AND kept_by IS NULL;
    ALTER TABLE sales RENAME COLUMN pc_app_id TO legacy_pc_app_id;
    ALTER TABLE sales RENAME COLUMN pc_ext_id TO legacy_pc_ext_id;
    ALTER TABLE sales RENAME COLUMN pc_balance TO legacy_pc_balance;
  END IF;
END $$;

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
  ALTER TABLE pc_bar_sales ENABLE ROW LEVEL SECURITY;
  ALTER TABLE pc_bar_sales FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'pc_bar_sales' AND policyname = 'business_isolation') THEN
      CREATE POLICY business_isolation ON pc_bar_sales FOR ALL TO tillo_app
        USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
        WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON pc_bar_sales TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'pc_bar_sales') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.pc_bar_sales OWNER TO tillo_app;
    END IF;
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
