-- 041: расход материалов на услугу салона — та же техкарта, что у блюда, только для услуги.
-- • service_materials — сколько продукта уходит на одну услугу (граммы у весового, штуки у остальных):
--   окрашивание = краска 60 г + оксид 90 г + перчатки 1 шт.
-- • Оплата визита списывает материалы его услуг; stock_moves.visit_id — чей это расход (история продукта).
-- • visit_items.materials_cost и visits.materials_cost — себестоимость материалов на момент оплаты:
--   отчёт вычитает её из прибыли, как себестоимость товаров. Процент мастеру считается как раньше — от услуги.

CREATE TABLE IF NOT EXISTS service_materials (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  service_id    INTEGER NOT NULL REFERENCES services(id),
  ingredient_id INTEGER NOT NULL REFERENCES products(id),
  qty           INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 1000000),
  sort_order    INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT uniq_service_material UNIQUE (service_id, ingredient_id)
);
CREATE INDEX IF NOT EXISTS idx_service_materials_business ON service_materials (business_id, service_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_service_materials_ingredient ON service_materials (ingredient_id);

ALTER TABLE stock_moves ADD COLUMN IF NOT EXISTS visit_id INTEGER REFERENCES visits(id);
CREATE INDEX IF NOT EXISTS idx_stock_moves_visit ON stock_moves (visit_id) WHERE visit_id IS NOT NULL;
ALTER TABLE visit_items ADD COLUMN IF NOT EXISTS materials_cost INTEGER NOT NULL DEFAULT 0;
ALTER TABLE visits ADD COLUMN IF NOT EXISTS materials_cost INTEGER NOT NULL DEFAULT 0;

DO $$
DECLARE
  granted boolean := false;
BEGIN
  EXECUTE 'ALTER TABLE service_materials ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE service_materials FORCE ROW LEVEL SECURITY';
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'service_materials' AND policyname = 'business_isolation') THEN
    EXECUTE $p$
      CREATE POLICY business_isolation ON service_materials FOR ALL TO tillo_app
        USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
        WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
    $p$;
  END IF;
  -- Состав правят целиком: старые строки удаляются, новые вставляются
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON service_materials TO tillo_app';
  EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE service_materials_id_seq TO tillo_app';
  IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
    granted := true;
  END IF;
  IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'service_materials') IS DISTINCT FROM 'tillo_app' THEN
    EXECUTE 'ALTER TABLE public.service_materials OWNER TO tillo_app';
    EXECUTE 'ALTER SEQUENCE public.service_materials_id_seq OWNER TO tillo_app';
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
