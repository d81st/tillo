-- Ядро + модули, шаг 4: «за что платят» — общее поле вместо колонки под каждую отрасль.
-- В денежных таблицах ядра (оплаты, продажи, долги, фискальные чеки, онлайн-заявки) привязка к делу отрасли — пара
-- ref_type + ref_id: session (сессия клуба), visit (визит салона), membership (абонемент клуба), tournament,
-- salon_pass, salon_gift, school_enrollment, hotel_stay. Новая отрасль колонок не добавляет — у неё свой ref_type.
-- Старые колонки переименованы в legacy_* (данные остаются для сверки), код их не читает и не пишет;
-- удалим отдельной миграцией после проверки на проде.

-- Перенос идёт по всем бизнесам сразу: системный режим, как в 039 и 063 (таблицы под FORCE ROW LEVEL SECURITY)
SELECT set_config('app.bypass', 'on', true);

-- ---------- Оплаты ----------
ALTER TABLE payments ADD COLUMN IF NOT EXISTS ref_type TEXT, ADD COLUMN IF NOT EXISTS ref_id INTEGER;
-- Журнал денег неизменяем (payments_guard): перенос привязок — единственное разрешённое переписывание
ALTER TABLE payments DISABLE TRIGGER USER;
UPDATE payments SET
  ref_type = CASE
    WHEN school_enrollment_id IS NOT NULL THEN 'school_enrollment'
    WHEN tournament_id IS NOT NULL THEN 'tournament'
    WHEN salon_gift_id IS NOT NULL THEN 'salon_gift'
    WHEN salon_pass_id IS NOT NULL THEN 'salon_pass'
    WHEN membership_id IS NOT NULL THEN 'membership'
    WHEN visit_id IS NOT NULL THEN 'visit'
    WHEN session_id IS NOT NULL THEN 'session'
  END,
  ref_id = COALESCE(school_enrollment_id, tournament_id, salon_gift_id, salon_pass_id, membership_id, visit_id, session_id)
WHERE ref_type IS NULL
  AND COALESCE(school_enrollment_id, tournament_id, salon_gift_id, salon_pass_id, membership_id, visit_id, session_id) IS NOT NULL;
ALTER TABLE payments ENABLE TRIGGER USER;
ALTER TABLE payments RENAME COLUMN session_id TO legacy_session_id;
ALTER TABLE payments RENAME COLUMN visit_id TO legacy_visit_id;
ALTER TABLE payments RENAME COLUMN membership_id TO legacy_membership_id;
ALTER TABLE payments RENAME COLUMN tournament_id TO legacy_tournament_id;
ALTER TABLE payments RENAME COLUMN salon_pass_id TO legacy_salon_pass_id;
ALTER TABLE payments RENAME COLUMN salon_gift_id TO legacy_salon_gift_id;
ALTER TABLE payments RENAME COLUMN school_enrollment_id TO legacy_school_enrollment_id;
ALTER TABLE payments ADD CONSTRAINT payments_ref_pair CHECK ((ref_type IS NULL) = (ref_id IS NULL) AND (ref_type IS NULL OR ref_type ~ '^[a-z][a-z0-9_]{0,31}$'));
CREATE INDEX IF NOT EXISTS idx_payments_ref ON payments (ref_type, ref_id) WHERE ref_type IS NOT NULL;

-- ---------- Продажи (чек на столе клуба, в визите салона, в номере гостиницы) ----------
ALTER TABLE sales ADD COLUMN IF NOT EXISTS ref_type TEXT, ADD COLUMN IF NOT EXISTS ref_id INTEGER;
UPDATE sales SET
  ref_type = CASE WHEN stay_id IS NOT NULL THEN 'hotel_stay' WHEN visit_id IS NOT NULL THEN 'visit' WHEN session_id IS NOT NULL THEN 'session' END,
  ref_id = COALESCE(stay_id, visit_id, session_id)
WHERE ref_type IS NULL AND COALESCE(stay_id, visit_id, session_id) IS NOT NULL;
ALTER TABLE sales RENAME COLUMN session_id TO legacy_session_id;
ALTER TABLE sales RENAME COLUMN visit_id TO legacy_visit_id;
ALTER TABLE sales RENAME COLUMN stay_id TO legacy_stay_id;
ALTER TABLE sales ADD CONSTRAINT sales_ref_pair CHECK ((ref_type IS NULL) = (ref_id IS NULL) AND (ref_type IS NULL OR ref_type ~ '^[a-z][a-z0-9_]{0,31}$'));
CREATE INDEX IF NOT EXISTS idx_sales_ref ON sales (ref_type, ref_id) WHERE ref_type IS NOT NULL;

-- ---------- Долги ----------
ALTER TABLE debts ADD COLUMN IF NOT EXISTS ref_type TEXT, ADD COLUMN IF NOT EXISTS ref_id INTEGER;
ALTER TABLE debts DISABLE TRIGGER USER;
UPDATE debts SET
  ref_type = CASE WHEN visit_id IS NOT NULL THEN 'visit' WHEN session_id IS NOT NULL THEN 'session' END,
  ref_id = COALESCE(visit_id, session_id)
WHERE ref_type IS NULL AND COALESCE(visit_id, session_id) IS NOT NULL;
ALTER TABLE debts ENABLE TRIGGER USER;
ALTER TABLE debts RENAME COLUMN session_id TO legacy_session_id;
ALTER TABLE debts RENAME COLUMN visit_id TO legacy_visit_id;
ALTER TABLE debts ADD CONSTRAINT debts_ref_pair CHECK ((ref_type IS NULL) = (ref_id IS NULL) AND (ref_type IS NULL OR ref_type ~ '^[a-z][a-z0-9_]{0,31}$'));
CREATE INDEX IF NOT EXISTS idx_debts_ref ON debts (ref_type, ref_id) WHERE ref_type IS NOT NULL;

-- Долг нельзя переписать: «за что» теперь в ref_type + ref_id
CREATE OR REPLACE FUNCTION debts_guard() RETURNS trigger LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Долг нельзя удалить — только исправить или списать с причиной' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.customer_id <> OLD.customer_id OR NEW.source <> OLD.source OR NEW.created_by <> OLD.created_by
     OR NEW.created_at <> OLD.created_at OR NEW.business_id <> OLD.business_id
     OR NEW.ref_type IS DISTINCT FROM OLD.ref_type OR NEW.ref_id IS DISTINCT FROM OLD.ref_id
     OR NEW.sale_id IS DISTINCT FROM OLD.sale_id THEN
    RAISE EXCEPTION 'Долг нельзя переписать — исправление делается отдельной записью' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.amount > OLD.amount THEN
    RAISE EXCEPTION 'Увеличить долг можно только новой записью' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.written_off < OLD.written_off OR (OLD.voided_at IS NOT NULL AND NEW.voided_at IS DISTINCT FROM OLD.voided_at) THEN
    RAISE EXCEPTION 'Списание и аннулирование долга не отменяются' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

-- ---------- Фискальные чеки ----------
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS ref_type TEXT, ADD COLUMN IF NOT EXISTS ref_id INTEGER;
UPDATE fiscal_receipts SET
  ref_type = CASE WHEN visit_id IS NOT NULL THEN 'visit' WHEN session_id IS NOT NULL THEN 'session' END,
  ref_id = COALESCE(visit_id, session_id)
WHERE ref_type IS NULL AND COALESCE(visit_id, session_id) IS NOT NULL;
ALTER TABLE fiscal_receipts RENAME COLUMN session_id TO legacy_session_id;
ALTER TABLE fiscal_receipts RENAME COLUMN visit_id TO legacy_visit_id;
ALTER TABLE fiscal_receipts ADD CONSTRAINT fiscal_receipts_ref_pair CHECK ((ref_type IS NULL) = (ref_id IS NULL) AND (ref_type IS NULL OR ref_type ~ '^[a-z][a-z0-9_]{0,31}$'));

-- ---------- Онлайн-заявки (оплата по QR) ----------
ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS ref_type TEXT, ADD COLUMN IF NOT EXISTS ref_id INTEGER;
UPDATE online_payments SET
  ref_type = CASE WHEN stay_id IS NOT NULL THEN 'hotel_stay' WHEN visit_id IS NOT NULL THEN 'visit' WHEN session_id IS NOT NULL THEN 'session' END,
  ref_id = COALESCE(stay_id, visit_id, session_id)
WHERE ref_type IS NULL AND COALESCE(stay_id, visit_id, session_id) IS NOT NULL;
ALTER TABLE online_payments RENAME COLUMN session_id TO legacy_session_id;
ALTER TABLE online_payments RENAME COLUMN visit_id TO legacy_visit_id;
ALTER TABLE online_payments RENAME COLUMN stay_id TO legacy_stay_id;
ALTER TABLE online_payments ADD CONSTRAINT online_payments_ref_pair CHECK ((ref_type IS NULL) = (ref_id IS NULL) AND (ref_type IS NULL OR ref_type ~ '^[a-z][a-z0-9_]{0,31}$'));

SELECT set_config('app.bypass', 'off', true);
