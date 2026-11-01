-- Магазин: продажа на вес.
-- • products.by_weight — товар продают на вес: цена и себестоимость — за килограмм, остаток, приход,
--   списание и ревизия — в граммах (целые числа: деньги и склад считаются точно, без дробей).
-- • sale_items.qty_unit — делитель количества: 1000, если qty в граммах (unit_price и unit_cost — за кг);
--   сумма строки = unit_price × qty / qty_unit, себестоимость — так же.

ALTER TABLE products ADD COLUMN IF NOT EXISTS by_weight BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS qty_unit INTEGER NOT NULL DEFAULT 1;
ALTER TABLE sale_items DROP CONSTRAINT IF EXISTS sale_items_qty_unit_check;
ALTER TABLE sale_items ADD CONSTRAINT sale_items_qty_unit_check CHECK (qty_unit IN (1, 1000));
