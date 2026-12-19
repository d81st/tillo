-- Склад и бар.
-- • products.stock_qty — остаток на баре (с него продают); products.warehouse_qty — на складе (если клуб ведёт склад отдельно).
-- • Движения: location — где изменился остаток; новые виды: выдача в бар, возврат на склад, ревизия бара при сдаче смены.
-- • Ревизия бара: пересчёт при закрытии смены, как сверка наличных; итог хранится в смене.
ALTER TABLE products
  ADD COLUMN IF NOT EXISTS warehouse_qty INTEGER NOT NULL DEFAULT 0;

ALTER TABLE stock_moves
  ADD COLUMN IF NOT EXISTS location TEXT NOT NULL DEFAULT 'bar' CHECK (location IN ('bar', 'warehouse')),
  ADD COLUMN IF NOT EXISTS shift_id INTEGER REFERENCES shifts(id);
ALTER TABLE stock_moves DROP CONSTRAINT IF EXISTS stock_moves_kind_check;
ALTER TABLE stock_moves ADD CONSTRAINT stock_moves_kind_check
  CHECK (kind IN ('in', 'sale', 'sale_cancel', 'writeoff', 'inventory', 'to_bar', 'to_warehouse', 'revision'));

ALTER TABLE business_settings
  ADD COLUMN IF NOT EXISTS separate_warehouse BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE shifts
  ADD COLUMN IF NOT EXISTS bar_revision JSONB,
  -- Недостача бара в деньгах по цене продажи (минус — излишек)
  ADD COLUMN IF NOT EXISTS bar_shortage BIGINT;
