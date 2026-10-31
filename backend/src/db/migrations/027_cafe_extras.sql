-- Кафе: варианты и добавки к блюдам, обслуживание (%) в счёте за столом.
-- • product_options: kind 'one' — выбор одного в группе (размер, мясо), обязателен, если у блюда есть такая группа;
--   kind 'add' — добавка по желанию (сыр, соус), можно несколько. price_delta — прибавка к цене блюда.
-- • Позиция заказа хранит выбранные варианты снимком (название и прибавка) — цена позиции уже с ними.
-- • Обслуживание: процент заведения к счёту за столом (с собой — без него); сумма хранится в заказе.

CREATE TABLE IF NOT EXISTS product_options (
  id          SERIAL PRIMARY KEY,
  club_id     INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  product_id  INTEGER NOT NULL REFERENCES products(id),
  kind        TEXT NOT NULL CHECK (kind IN ('one', 'add')),
  group_name  TEXT NOT NULL DEFAULT '' CHECK (char_length(group_name) <= 40),
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  price_delta INTEGER NOT NULL DEFAULT 0 CHECK (price_delta BETWEEN -10000000 AND 10000000),
  sort_order  INTEGER NOT NULL DEFAULT 0,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE
);
CREATE INDEX IF NOT EXISTS idx_product_options_product ON product_options (club_id, product_id, sort_order);

ALTER TABLE cafe_order_items ADD COLUMN IF NOT EXISTS options JSONB NOT NULL DEFAULT '[]';

ALTER TABLE business_settings
  ADD COLUMN IF NOT EXISTS cafe_service_pct NUMERIC(4, 1) NOT NULL DEFAULT 0 CHECK (cafe_service_pct BETWEEN 0 AND 30);

ALTER TABLE cafe_orders
  ADD COLUMN IF NOT EXISTS discount_amount BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS service_amount BIGINT NOT NULL DEFAULT 0;

DO $$
BEGIN
  ALTER TABLE product_options ENABLE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'product_options' AND policyname = 'club_isolation') THEN
      CREATE POLICY club_isolation ON product_options FOR ALL TO tillo_app
        USING (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
        WITH CHECK (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON product_options TO tillo_app;
    GRANT USAGE, SELECT ON SEQUENCE product_options_id_seq TO tillo_app;
  END IF;
END $$;
