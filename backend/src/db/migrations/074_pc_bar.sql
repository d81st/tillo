-- 074: бар в кассе приложения ПК-зала. Касса продаёт товары с сайта и без интернета, а потом присылает
-- продажи. На сайте это обычные продажи бара (sales/sale_items/payments): склад, себестоимость, выручка.
-- • sales.pc_app_id / pc_ext_id — из какой кассы и под каким номером пришла продажа (повтор не дублирует).
--   У таких продаж нет смены сайта (у кассы приложения свои смены) — в отчёт смены сайта они не входят.
-- • sales.pc_balance — часть чека, оплаченная с баланса гостя: эти деньги уже в выручке как пополнение,
--   поэтому в сумму чека (total) не входят.
ALTER TABLE sales ADD COLUMN IF NOT EXISTS pc_app_id INTEGER REFERENCES club_apps(id);
ALTER TABLE sales ADD COLUMN IF NOT EXISTS pc_ext_id TEXT;
ALTER TABLE sales ADD COLUMN IF NOT EXISTS pc_balance BIGINT NOT NULL DEFAULT 0;
CREATE UNIQUE INDEX IF NOT EXISTS uq_sales_pc_ext ON sales (business_id, pc_ext_id) WHERE pc_ext_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_sales_pc_app ON sales (pc_app_id) WHERE pc_app_id IS NOT NULL;
