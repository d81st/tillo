-- Магазин: новая отрасль на основе товаров, склада и кассы смены.
-- • industry 'shop': касса со штрихкодами (камера телефона или поиск), склад, продажи в долг.
-- • Штрихкод товара уникален среди продаваемых товаров бизнеса — по нему товар находится одним сканом.
-- • Приход от поставщика — документом: поставщик, позиции с закупочной ценой, оплата из кассы (расход «Закупка»).

ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_industry_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_industry_check
  CHECK (industry IN ('game_club', 'billiard', 'salon', 'shop'));

-- Владелец сам работает за кассой (маленький магазин, салон без администратора):
-- открывает смену, продаёт, принимает оплату. По умолчанию выключено — принцип «четырёх глаз».
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS owner_works BOOLEAN NOT NULL DEFAULT FALSE;

CREATE UNIQUE INDEX IF NOT EXISTS uniq_products_barcode ON products (club_id, barcode) WHERE barcode <> '' AND is_active;

CREATE TABLE IF NOT EXISTS stock_receipts (
  id             SERIAL PRIMARY KEY,
  club_id        INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  supplier       TEXT NOT NULL DEFAULT '' CHECK (char_length(supplier) <= 80),
  total          BIGINT NOT NULL DEFAULT 0,
  items_count    INTEGER NOT NULL DEFAULT 0,
  -- Оплачено поставщику: из кассы смены / картой; NULL — не оплачено сейчас (в долг поставщику)
  paid_method    TEXT CHECK (paid_method IN ('cash', 'card')),
  expense_id     INTEGER REFERENCES expenses(id),
  comment        TEXT NOT NULL DEFAULT '' CHECK (char_length(comment) <= 300),
  shift_id       INTEGER REFERENCES shifts(id),
  created_by     INTEGER REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stock_receipts_club ON stock_receipts (club_id, created_at DESC);

ALTER TABLE stock_moves ADD COLUMN IF NOT EXISTS receipt_id INTEGER REFERENCES stock_receipts(id);
CREATE INDEX IF NOT EXISTS idx_stock_moves_receipt ON stock_moves (receipt_id) WHERE receipt_id IS NOT NULL;

DO $$
BEGIN
  ALTER TABLE stock_receipts ENABLE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gameclub_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'stock_receipts' AND policyname = 'club_isolation') THEN
      CREATE POLICY club_isolation ON stock_receipts FOR ALL TO gameclub_app
        USING (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
        WITH CHECK (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE ON stock_receipts TO gameclub_app;
    GRANT USAGE, SELECT ON SEQUENCE stock_receipts_id_seq TO gameclub_app;
  END IF;
END $$;
