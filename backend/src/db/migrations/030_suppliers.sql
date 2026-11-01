-- Магазин: поставщики и долг поставщику.
-- • suppliers — справочник поставщиков бизнеса (название уникально без учёта регистра).
-- • stock_receipts.supplier_id — чей приход; название в stock_receipts.supplier остаётся снимком.
-- • supplier_payments — оплаты поставщику: при приходе или позже, частями; каждая оплата — расход «Закупка»
--   (наличные — из кассы смены). Удалили расход — оплата не считается.
-- • Долг поставщику = сумма его приходов − оплаты.
-- Перенос: поставщики заводятся из названий в прошлых приходах; оплаченные сразу приходы становятся оплатами.

CREATE TABLE IF NOT EXISTS suppliers (
  id          SERIAL PRIMARY KEY,
  club_id     INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  phone       TEXT NOT NULL DEFAULT '' CHECK (char_length(phone) <= 20),
  note        TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_suppliers_name ON suppliers (club_id, LOWER(name));

ALTER TABLE stock_receipts ADD COLUMN IF NOT EXISTS supplier_id INTEGER REFERENCES suppliers(id);
CREATE INDEX IF NOT EXISTS idx_stock_receipts_supplier ON stock_receipts (supplier_id);

CREATE TABLE IF NOT EXISTS supplier_payments (
  id           SERIAL PRIMARY KEY,
  club_id      INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  supplier_id  INTEGER NOT NULL REFERENCES suppliers(id),
  -- Оплата при приходе — ссылка на него; оплата долга позже — без привязки к приходу
  receipt_id   INTEGER REFERENCES stock_receipts(id),
  amount       BIGINT NOT NULL CHECK (amount > 0),
  method       TEXT NOT NULL CHECK (method IN ('cash', 'card')),
  expense_id   INTEGER REFERENCES expenses(id),
  shift_id     INTEGER REFERENCES shifts(id),
  note         TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  created_by   INTEGER REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_supplier_payments_supplier ON supplier_payments (supplier_id, created_at);

-- Перенос прошлых приходов
INSERT INTO suppliers (club_id, name)
SELECT DISTINCT ON (club_id, LOWER(TRIM(supplier))) club_id, TRIM(supplier)
FROM stock_receipts WHERE TRIM(supplier) <> ''
ORDER BY club_id, LOWER(TRIM(supplier)), created_at
ON CONFLICT DO NOTHING;

UPDATE stock_receipts r SET supplier_id = s.id
FROM suppliers s
WHERE r.supplier_id IS NULL AND s.club_id = r.club_id AND LOWER(s.name) = LOWER(TRIM(r.supplier));

INSERT INTO supplier_payments (club_id, supplier_id, receipt_id, amount, method, expense_id, shift_id, note, created_by, created_at)
SELECT r.club_id, r.supplier_id, r.id, r.total, r.paid_method, r.expense_id, r.shift_id, 'Оплата при приходе', r.created_by, r.created_at
FROM stock_receipts r
WHERE r.paid_method IS NOT NULL AND r.supplier_id IS NOT NULL AND r.total > 0
  AND NOT EXISTS (SELECT 1 FROM supplier_payments p WHERE p.receipt_id = r.id);

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['suppliers', 'supplier_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'club_isolation') THEN
        EXECUTE format(
          'CREATE POLICY club_isolation ON %I FOR ALL TO tillo_app
             USING (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
             WITH CHECK (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))', t);
      END IF;
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO tillo_app', t || '_id_seq');
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    GRANT SELECT, INSERT, UPDATE ON suppliers TO tillo_app;
    -- Оплату не правят и не удаляют: отменяют удалением её расхода
    GRANT SELECT, INSERT ON supplier_payments TO tillo_app;
  END IF;
END $$;
