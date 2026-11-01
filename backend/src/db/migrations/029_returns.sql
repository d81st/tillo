-- Магазин: возврат товара покупателем.
-- • sale_returns — возврат по чеку: деньги из кассы текущей смены (наличными или на карту), причина обязательна.
--   Деньги проходят обычным платежом-возвратом (payments: kind 'refund', сумма с минусом) — касса смены их видит.
-- • sale_return_items — какие позиции и сколько вернули; restocked — товар вернулся на полку (иначе брак — списан).
-- • sale_items.returned_qty — сколько уже вернули: больше, чем купили, не вернуть.
-- Выручка и себестоимость уменьшаются в день (смену) возврата, а не задним числом.

CREATE TABLE IF NOT EXISTS sale_returns (
  id          SERIAL PRIMARY KEY,
  club_id     INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  sale_id     INTEGER NOT NULL REFERENCES sales(id),
  shift_id    INTEGER NOT NULL REFERENCES shifts(id),
  total       BIGINT NOT NULL CHECK (total >= 0),
  -- Себестоимость товара, вернувшегося на полку (уменьшает себестоимость продаж периода)
  cost        BIGINT NOT NULL DEFAULT 0 CHECK (cost >= 0),
  method      TEXT NOT NULL CHECK (method IN ('cash', 'card')),
  reason      TEXT NOT NULL CHECK (char_length(reason) BETWEEN 2 AND 200),
  payment_id  INTEGER REFERENCES payments(id),
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sale_returns_club ON sale_returns (club_id, created_at);
CREATE INDEX IF NOT EXISTS idx_sale_returns_sale ON sale_returns (sale_id);
CREATE INDEX IF NOT EXISTS idx_sale_returns_shift ON sale_returns (shift_id);

CREATE TABLE IF NOT EXISTS sale_return_items (
  id            SERIAL PRIMARY KEY,
  club_id       INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  return_id     INTEGER NOT NULL REFERENCES sale_returns(id),
  sale_item_id  INTEGER NOT NULL REFERENCES sale_items(id),
  qty           INTEGER NOT NULL CHECK (qty > 0),
  amount        BIGINT NOT NULL CHECK (amount >= 0),
  restocked     BOOLEAN NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sale_return_items_item ON sale_return_items (sale_item_id);

ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS returned_qty INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sale_items DROP CONSTRAINT IF EXISTS sale_items_returned_qty_check;
ALTER TABLE sale_items ADD CONSTRAINT sale_items_returned_qty_check CHECK (returned_qty >= 0 AND returned_qty <= qty);

ALTER TABLE stock_moves DROP CONSTRAINT IF EXISTS stock_moves_kind_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_kind_check
  CHECK (kind IN ('in', 'sale', 'sale_cancel', 'writeoff', 'inventory', 'to_bar', 'to_warehouse', 'revision', 'return'));

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['sale_returns', 'sale_return_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'club_isolation') THEN
        EXECUTE format(
          'CREATE POLICY club_isolation ON %I FOR ALL TO tillo_app
             USING (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
             WITH CHECK (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))', t);
      END IF;
      -- Возврат не правят и не удаляют: ошибку исправляют новой операцией
      EXECUTE format('GRANT SELECT, INSERT ON %I TO tillo_app', t);
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO tillo_app', t || '_id_seq');
    END IF;
  END LOOP;
END $$;
