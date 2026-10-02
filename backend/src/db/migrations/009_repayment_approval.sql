-- 009: утверждение погашений долга владельцем (принцип «четырёх глаз»).
-- Кассир принимает оплату долга — погашение «ждёт утверждения». Владелец сверяет кассу и карту
-- и утверждает (или отмечает «не сходится» с комментарием). Утверждённое погашение окончательно:
-- его нельзя ни изменить, ни отменить.

ALTER TABLE payments ADD COLUMN IF NOT EXISTS review_status TEXT;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reviewed_by INTEGER REFERENCES users(id);
ALTER TABLE payments ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS review_note TEXT NOT NULL DEFAULT '';
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_review_status_check') THEN
    ALTER TABLE payments ADD CONSTRAINT payments_review_status_check
      CHECK (review_status IS NULL OR review_status IN ('pending', 'approved', 'disputed'));
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_payments_review ON payments (club_id, review_status) WHERE review_status IS NOT NULL;

-- Каждое новое погашение долга ждёт утверждения — это решает база, а не программа
CREATE OR REPLACE FUNCTION payments_review_default() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.source = 'debt' THEN
    NEW.review_status := 'pending';
    NEW.reviewed_by := NULL;
    NEW.reviewed_at := NULL;
  END IF;
  RETURN NEW;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'payments_review_default') THEN
    CREATE TRIGGER payments_review_default BEFORE INSERT ON payments
      FOR EACH ROW EXECUTE FUNCTION payments_review_default();
  END IF;
END $$;

-- Журнал денег: менять можно только отметку отмены и проверку владельца; утверждённое — окончательно
CREATE OR REPLACE FUNCTION payments_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  r payments%ROWTYPE;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Платёж нельзя удалить — только отменить с причиной' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.voided_at IS NOT NULL AND NEW.voided_at IS DISTINCT FROM OLD.voided_at THEN
    RAISE EXCEPTION 'Отмену платежа нельзя отменить' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.review_status = 'approved' AND (
       NEW.review_status IS DISTINCT FROM OLD.review_status OR NEW.reviewed_by IS DISTINCT FROM OLD.reviewed_by
       OR NEW.reviewed_at IS DISTINCT FROM OLD.reviewed_at OR NEW.review_note IS DISTINCT FROM OLD.review_note
       OR NEW.voided_at IS DISTINCT FROM OLD.voided_at) THEN
    RAISE EXCEPTION 'Погашение уже утверждено владельцем — изменить или отменить его нельзя' USING ERRCODE = 'P0001';
  END IF;
  IF OLD.voided_at IS NOT NULL AND NEW.review_status IS DISTINCT FROM OLD.review_status THEN
    RAISE EXCEPTION 'Отменённый платёж не утверждается' USING ERRCODE = 'P0001';
  END IF;
  r := NEW;
  r.voided_at := OLD.voided_at;
  r.review_status := OLD.review_status;
  r.reviewed_by := OLD.reviewed_by;
  r.reviewed_at := OLD.reviewed_at;
  r.review_note := OLD.review_note;
  IF r IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Платёж нельзя переписать' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

-- Погашения, принятые до появления утверждения, считаются утверждёнными
-- (после замены защиты выше — старая версия не разрешала менять эти поля)
UPDATE payments SET review_status = 'approved', reviewed_at = created_at, review_note = 'до введения утверждения'
WHERE source = 'debt' AND review_status IS NULL AND voided_at IS NULL;
