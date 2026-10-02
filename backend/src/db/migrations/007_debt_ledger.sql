-- 007: долги как кредитная история.
-- * debt_ledger — журнал всех движений по долгам клиента: начисление, оплата, списание, исправление.
--   Его ведёт сама база (триггеры на debts и payments), поэтому в него попадает любая операция,
--   из какой бы части программы она ни пришла. Изменить или удалить запись журнала нельзя никому —
--   ошибку исправляют новой записью с причиной.
-- * Долги и платежи по долгам нельзя удалить; клиента, у которого был долг, нельзя удалить или скрыть.
-- * Карточка клиента: статус доверия, личный лимит, поручитель (клиент этого же клуба), согласие на данные.
-- * Настройки клуба: лимиты по умолчанию, срок возврата, быстрые причины долга.

-- ============ Кто и почему (ставит сервер в контексте запроса) ============
CREATE OR REPLACE FUNCTION app_user_id() RETURNS integer
  LANGUAGE sql STABLE SET search_path = pg_catalog
  AS $$ SELECT nullif(current_setting('app.user_id', true), '')::integer $$;

CREATE OR REPLACE FUNCTION app_reason() RETURNS text
  LANGUAGE sql STABLE SET search_path = pg_catalog
  AS $$ SELECT coalesce(current_setting('app.reason', true), '') $$;

-- ============ Журнал долгов ============
CREATE TABLE IF NOT EXISTS debt_ledger (
  id          BIGSERIAL PRIMARY KEY,
  club_id     INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  kind        TEXT NOT NULL CHECK (kind IN ('charge', 'payment', 'writeoff', 'correction')),
  amount      BIGINT NOT NULL CHECK (amount <> 0), -- плюс — долг вырос, минус — уменьшился
  reason      TEXT NOT NULL DEFAULT '',
  method      TEXT,                                -- для оплат: cash / card
  debt_id     INTEGER REFERENCES debts(id),
  payment_id  INTEGER REFERENCES payments(id),
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_debt_ledger_club ON debt_ledger (club_id);
CREATE INDEX IF NOT EXISTS idx_debt_ledger_customer ON debt_ledger (customer_id, created_at);
CREATE INDEX IF NOT EXISTS idx_debt_ledger_debt ON debt_ledger (debt_id);

-- Перенос истории: из текущих долгов и платежей (баланс по каждому клиенту совпадает с прежним расчётом)
INSERT INTO debt_ledger (club_id, customer_id, kind, amount, reason, debt_id, created_by, created_at)
SELECT d.club_id, d.customer_id, 'charge', d.amount, d.reason, d.id, d.created_by, d.created_at
FROM debts d
WHERE NOT EXISTS (SELECT 1 FROM debt_ledger);

INSERT INTO debt_ledger (club_id, customer_id, kind, amount, reason, debt_id, created_by, created_at)
SELECT d.club_id, d.customer_id, 'writeoff', -d.written_off, d.written_off_reason, d.id, d.written_off_by, COALESCE(d.written_off_at, d.created_at)
FROM debts d
WHERE d.written_off > 0 AND NOT EXISTS (SELECT 1 FROM debt_ledger WHERE kind <> 'charge');

INSERT INTO debt_ledger (club_id, customer_id, kind, amount, method, debt_id, payment_id, created_by, created_at)
SELECT p.club_id, d.customer_id, 'payment', -p.amount, p.method, d.id, p.id, p.created_by, p.created_at
FROM payments p JOIN debts d ON d.id = p.debt_id
WHERE p.amount <> 0 AND NOT EXISTS (SELECT 1 FROM debt_ledger WHERE kind = 'payment');

INSERT INTO debt_ledger (club_id, customer_id, kind, amount, reason, debt_id, payment_id, created_at)
SELECT p.club_id, d.customer_id, 'correction', p.amount, 'Оплата отменена', d.id, p.id, p.voided_at
FROM payments p JOIN debts d ON d.id = p.debt_id
WHERE p.voided_at IS NOT NULL AND p.amount <> 0
  AND NOT EXISTS (SELECT 1 FROM debt_ledger WHERE kind = 'correction' AND payment_id IS NOT NULL);

INSERT INTO debt_ledger (club_id, customer_id, kind, amount, reason, debt_id, created_at)
SELECT d.club_id, d.customer_id, 'correction',
       -(d.amount - d.written_off - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.debt_id = d.id AND p.voided_at IS NULL), 0)),
       'Долг аннулирован', d.id, d.voided_at
FROM debts d
WHERE d.voided_at IS NOT NULL
  AND d.amount - d.written_off - COALESCE((SELECT SUM(p.amount) FROM payments p WHERE p.debt_id = d.id AND p.voided_at IS NULL), 0) <> 0
  AND NOT EXISTS (SELECT 1 FROM debt_ledger WHERE kind = 'correction' AND payment_id IS NULL);

-- ============ Журнал неизменяем ============
CREATE OR REPLACE FUNCTION debt_ledger_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Журнал долгов нельзя изменить или удалить — исправление делается новой записью'
    USING ERRCODE = 'P0001';
END $$;

DROP TRIGGER IF EXISTS debt_ledger_no_change ON debt_ledger;
CREATE TRIGGER debt_ledger_no_change BEFORE UPDATE OR DELETE ON debt_ledger
  FOR EACH ROW EXECUTE FUNCTION debt_ledger_immutable();
DROP TRIGGER IF EXISTS debt_ledger_no_truncate ON debt_ledger;
CREATE TRIGGER debt_ledger_no_truncate BEFORE TRUNCATE ON debt_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION debt_ledger_immutable();

-- ============ Долги: нельзя удалить и переписать ============
CREATE OR REPLACE FUNCTION debts_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Долг нельзя удалить — только исправить или списать с причиной' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.customer_id <> OLD.customer_id OR NEW.source <> OLD.source OR NEW.created_by <> OLD.created_by
     OR NEW.created_at <> OLD.created_at OR NEW.club_id <> OLD.club_id
     OR NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.sale_id IS DISTINCT FROM OLD.sale_id THEN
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

DROP TRIGGER IF EXISTS debts_guard ON debts;
CREATE TRIGGER debts_guard BEFORE UPDATE OR DELETE ON debts
  FOR EACH ROW EXECUTE FUNCTION debts_guard();

CREATE OR REPLACE FUNCTION debts_to_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  paid bigint;
  left_amount bigint;
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO debt_ledger (club_id, customer_id, kind, amount, reason, debt_id, created_by, created_at)
    VALUES (NEW.club_id, NEW.customer_id, 'charge', NEW.amount, NEW.reason, NEW.id, NEW.created_by, NEW.created_at);
    RETURN NEW;
  END IF;
  IF NEW.amount < OLD.amount THEN
    INSERT INTO debt_ledger (club_id, customer_id, kind, amount, reason, debt_id, created_by)
    VALUES (NEW.club_id, NEW.customer_id, 'correction', NEW.amount - OLD.amount,
            COALESCE(NULLIF(app_reason(), ''), 'Сумма долга уменьшена'), NEW.id, app_user_id());
  END IF;
  IF NEW.written_off > OLD.written_off THEN
    INSERT INTO debt_ledger (club_id, customer_id, kind, amount, reason, debt_id, created_by)
    VALUES (NEW.club_id, NEW.customer_id, 'writeoff', OLD.written_off - NEW.written_off,
            NEW.written_off_reason, NEW.id, COALESCE(NEW.written_off_by, app_user_id()));
  END IF;
  IF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL THEN
    SELECT COALESCE(SUM(amount), 0) INTO paid FROM payments WHERE debt_id = NEW.id AND voided_at IS NULL;
    left_amount := NEW.amount - NEW.written_off - paid;
    IF left_amount <> 0 THEN
      INSERT INTO debt_ledger (club_id, customer_id, kind, amount, reason, debt_id, created_by)
      VALUES (NEW.club_id, NEW.customer_id, 'correction', -left_amount,
              COALESCE(NULLIF(app_reason(), ''), 'Долг аннулирован'), NEW.id, app_user_id());
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS debts_to_ledger ON debts;
CREATE TRIGGER debts_to_ledger AFTER INSERT OR UPDATE ON debts
  FOR EACH ROW EXECUTE FUNCTION debts_to_ledger();

-- ============ Платежи: журнал денег не удаляется и не переписывается ============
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
  -- Разрешено менять только отметку отмены
  r := NEW;
  r.voided_at := OLD.voided_at;
  IF r IS DISTINCT FROM OLD THEN
    RAISE EXCEPTION 'Платёж нельзя переписать' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS payments_guard ON payments;
CREATE TRIGGER payments_guard BEFORE UPDATE OR DELETE ON payments
  FOR EACH ROW EXECUTE FUNCTION payments_guard();

CREATE OR REPLACE FUNCTION payments_to_ledger() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  d record;
BEGIN
  IF NEW.debt_id IS NULL OR NEW.amount = 0 THEN
    RETURN NEW;
  END IF;
  SELECT customer_id, voided_at INTO d FROM debts WHERE id = NEW.debt_id;
  IF TG_OP = 'INSERT' THEN
    INSERT INTO debt_ledger (club_id, customer_id, kind, amount, method, debt_id, payment_id, created_by, created_at)
    VALUES (NEW.club_id, d.customer_id, 'payment', -NEW.amount, NEW.method, NEW.debt_id, NEW.id, NEW.created_by, NEW.created_at);
    IF NEW.voided_at IS NOT NULL THEN
      INSERT INTO debt_ledger (club_id, customer_id, kind, amount, reason, debt_id, payment_id, created_by)
      VALUES (NEW.club_id, d.customer_id, 'correction', NEW.amount, 'Оплата отменена', NEW.debt_id, NEW.id, app_user_id());
    END IF;
  ELSIF OLD.voided_at IS NULL AND NEW.voided_at IS NOT NULL AND d.voided_at IS NULL THEN
    INSERT INTO debt_ledger (club_id, customer_id, kind, amount, reason, debt_id, payment_id, created_by)
    VALUES (NEW.club_id, d.customer_id, 'correction', NEW.amount,
            COALESCE(NULLIF(app_reason(), ''), 'Оплата отменена'), NEW.debt_id, NEW.id, app_user_id());
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS payments_to_ledger ON payments;
CREATE TRIGGER payments_to_ledger AFTER INSERT OR UPDATE ON payments
  FOR EACH ROW EXECUTE FUNCTION payments_to_ledger();

-- ============ Клиенты: карточка доверия ============
ALTER TABLE customers ADD COLUMN IF NOT EXISTS trust_status TEXT NOT NULL DEFAULT 'normal';
ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_trust_status_check;
ALTER TABLE customers ADD CONSTRAINT customers_trust_status_check CHECK (trust_status IN ('reliable', 'normal', 'watch', 'stop'));
ALTER TABLE customers ADD COLUMN IF NOT EXISTS credit_limit BIGINT CHECK (credit_limit IS NULL OR credit_limit >= 0);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS guarantor_id INTEGER REFERENCES customers(id);
ALTER TABLE customers DROP CONSTRAINT IF EXISTS customers_guarantor_not_self;
ALTER TABLE customers ADD CONSTRAINT customers_guarantor_not_self CHECK (guarantor_id IS NULL OR guarantor_id <> id);
ALTER TABLE customers ADD COLUMN IF NOT EXISTS consent_at TIMESTAMPTZ;
ALTER TABLE customers ADD COLUMN IF NOT EXISTS consent_by INTEGER REFERENCES users(id);

-- Клиента с историей долгов нельзя удалить или скрыть
CREATE OR REPLACE FUNCTION customers_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM debt_ledger WHERE customer_id = OLD.id) THEN
      RAISE EXCEPTION 'Клиента с историей долгов нельзя удалить' USING ERRCODE = 'P0001';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD.is_active AND NOT NEW.is_active AND EXISTS (SELECT 1 FROM debt_ledger WHERE customer_id = OLD.id) THEN
    RAISE EXCEPTION 'Клиента с историей долгов нельзя скрыть из базы' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS customers_guard ON customers;
CREATE TRIGGER customers_guard BEFORE UPDATE OR DELETE ON customers
  FOR EACH ROW EXECUTE FUNCTION customers_guard();

-- Скрытые раньше клиенты с долгами возвращаются в базу
UPDATE customers c SET is_active = TRUE
WHERE NOT c.is_active AND EXISTS (SELECT 1 FROM debt_ledger l WHERE l.customer_id = c.id);

-- ============ Настройки клуба для долгов ============
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS credit_limit_normal BIGINT NOT NULL DEFAULT 50000;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS credit_limit_reliable BIGINT NOT NULL DEFAULT 200000;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS debt_term_days INTEGER NOT NULL DEFAULT 14;
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS debt_reasons TEXT[] NOT NULL DEFAULT ARRAY['Игра', 'Бар', 'Другое'];

-- ============ Доступ роли приложения и изоляция клубов ============
ALTER TABLE debt_ledger ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gameclub_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'debt_ledger' AND policyname = 'club_isolation') THEN
      CREATE POLICY club_isolation ON debt_ledger FOR ALL TO gameclub_app
        USING (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
        WITH CHECK (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()));
    END IF;
    -- Только чтение и добавление: изменить или удалить журнал роль приложения не может даже без триггеров
    GRANT SELECT, INSERT ON debt_ledger TO gameclub_app;
    GRANT USAGE, SELECT ON SEQUENCE debt_ledger_id_seq TO gameclub_app;
    GRANT EXECUTE ON FUNCTION app_user_id() TO gameclub_app;
    GRANT EXECUTE ON FUNCTION app_reason() TO gameclub_app;
  END IF;
END $$;
