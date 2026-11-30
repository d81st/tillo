-- Ядро + модули: удаляем старые колонки legacy_* (шаги 4 и 7) — решение владельца 30.11.
-- Привязки «за что платят» давно в ref_type + ref_id, продажи кассы ПК-зала — в pc_bar_sales; перед удалением
-- сверено на проде: всё, что лежало в legacy_*, есть в новых полях (оплаты — 236 строк, продажи — 24, расхождений 0).
-- Код эти колонки не читает. Вместе с ними уходят внешние ключи ядра на таблицы отраслей.
ALTER TABLE payments
  DROP COLUMN IF EXISTS legacy_session_id,
  DROP COLUMN IF EXISTS legacy_visit_id,
  DROP COLUMN IF EXISTS legacy_membership_id,
  DROP COLUMN IF EXISTS legacy_tournament_id,
  DROP COLUMN IF EXISTS legacy_salon_pass_id,
  DROP COLUMN IF EXISTS legacy_salon_gift_id,
  DROP COLUMN IF EXISTS legacy_school_enrollment_id;
ALTER TABLE sales
  DROP COLUMN IF EXISTS legacy_session_id,
  DROP COLUMN IF EXISTS legacy_visit_id,
  DROP COLUMN IF EXISTS legacy_stay_id,
  DROP COLUMN IF EXISTS legacy_pc_app_id,
  DROP COLUMN IF EXISTS legacy_pc_ext_id,
  DROP COLUMN IF EXISTS legacy_pc_balance;
ALTER TABLE debts
  DROP COLUMN IF EXISTS legacy_session_id,
  DROP COLUMN IF EXISTS legacy_visit_id;
ALTER TABLE fiscal_receipts
  DROP COLUMN IF EXISTS legacy_session_id,
  DROP COLUMN IF EXISTS legacy_visit_id;
ALTER TABLE online_payments
  DROP COLUMN IF EXISTS legacy_session_id,
  DROP COLUMN IF EXISTS legacy_visit_id,
  DROP COLUMN IF EXISTS legacy_stay_id;
