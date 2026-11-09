-- 040: техкарты. Блюдо (товар каталога) состоит из продуктов склада: плов = рис 150 г + мясо 100 г + морковь 80 г.
-- • product_recipe_items — состав: количество в единицах остатка продукта (граммы у весового, штуки у остальных).
--   Продажа блюда списывает продукты по составу; себестоимость блюда = сумма продуктов на момент продажи.
--   Своего остатка у блюда с техкартой нет — его готовят из продуктов.
-- • products.for_sale = false — сырьё: его принимают, списывают и считают на складе, но на экранах продажи его нет.

ALTER TABLE products ADD COLUMN IF NOT EXISTS for_sale BOOLEAN NOT NULL DEFAULT TRUE;

CREATE TABLE IF NOT EXISTS product_recipe_items (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  product_id    INTEGER NOT NULL REFERENCES products(id),
  ingredient_id INTEGER NOT NULL REFERENCES products(id),
  qty           INTEGER NOT NULL CHECK (qty BETWEEN 1 AND 1000000),
  sort_order    INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT product_recipe_items_not_self CHECK (product_id <> ingredient_id),
  CONSTRAINT uniq_product_recipe_item UNIQUE (product_id, ingredient_id)
);
CREATE INDEX IF NOT EXISTS idx_product_recipe_items_business ON product_recipe_items (business_id, product_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_product_recipe_items_ingredient ON product_recipe_items (ingredient_id);

DO $$
DECLARE
  granted boolean := false;
BEGIN
  EXECUTE 'ALTER TABLE product_recipe_items ENABLE ROW LEVEL SECURITY';
  EXECUTE 'ALTER TABLE product_recipe_items FORCE ROW LEVEL SECURITY';
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    RETURN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'product_recipe_items' AND policyname = 'business_isolation') THEN
    EXECUTE $p$
      CREATE POLICY business_isolation ON product_recipe_items FOR ALL TO tillo_app
        USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
        WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
    $p$;
  END IF;
  -- Состав правят целиком: старые строки удаляются, новые вставляются
  EXECUTE 'GRANT SELECT, INSERT, UPDATE, DELETE ON product_recipe_items TO tillo_app';
  EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE product_recipe_items_id_seq TO tillo_app';
  IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
    granted := true;
  END IF;
  IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'product_recipe_items') IS DISTINCT FROM 'tillo_app' THEN
    EXECUTE 'ALTER TABLE public.product_recipe_items OWNER TO tillo_app';
    EXECUTE 'ALTER SEQUENCE public.product_recipe_items_id_seq OWNER TO tillo_app';
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
