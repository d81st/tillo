-- 042: ревизия склада — пересчёт полок документом.
-- • stock_counts — ревизия: где считают (бар или склад), по какой категории, кто начал и кто провёл.
--   Открытая ревизия на одном месте — одна; считать можно в несколько заходов и с разных телефонов.
-- • stock_count_items — товары ревизии. expected_qty — остаток в системе в момент, когда товар посчитали:
--   продажи во время ревизии не искажают итог (при проведении остаток меняется на «посчитано − ожидалось»).
-- • Проведение: расхождения — движения 'revision' со ссылкой на ревизию (stock_moves.count_id);
--   недостача и излишек — в деньгах по цене закупки.

CREATE TABLE IF NOT EXISTS stock_counts (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'done', 'cancelled')),
  location      TEXT NOT NULL DEFAULT 'bar' CHECK (location IN ('bar', 'warehouse')),
  category      TEXT NOT NULL DEFAULT '' CHECK (char_length(category) <= 40),
  note          TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  created_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_by     INTEGER REFERENCES users(id),
  closed_at     TIMESTAMPTZ,
  counted_items INTEGER NOT NULL DEFAULT 0,
  changed_items INTEGER NOT NULL DEFAULT 0,
  shortage_cost BIGINT NOT NULL DEFAULT 0,
  surplus_cost  BIGINT NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_stock_counts_business ON stock_counts (business_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS uniq_open_stock_count ON stock_counts (business_id, location) WHERE status = 'open';

CREATE TABLE IF NOT EXISTS stock_count_items (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  count_id      INTEGER NOT NULL REFERENCES stock_counts(id),
  product_id    INTEGER NOT NULL REFERENCES products(id),
  expected_qty  INTEGER,
  counted_qty   INTEGER CHECK (counted_qty IS NULL OR counted_qty BETWEEN 0 AND 100000000),
  counted_by    INTEGER REFERENCES users(id),
  counted_at    TIMESTAMPTZ,
  -- Заполняются при проведении
  delta         INTEGER,
  unit_cost     INTEGER,
  CONSTRAINT uniq_stock_count_item UNIQUE (count_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_stock_count_items_business ON stock_count_items (business_id, count_id);

ALTER TABLE stock_moves ADD COLUMN IF NOT EXISTS count_id INTEGER REFERENCES stock_counts(id);
CREATE INDEX IF NOT EXISTS idx_stock_moves_count ON stock_moves (count_id) WHERE count_id IS NOT NULL;

DO $$
DECLARE
  t TEXT;
  granted boolean := false;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app')
     AND NOT pg_has_role(current_user, 'tillo_app', 'SET')
     AND current_user <> 'tillo_app' THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
    granted := true;
  END IF;
  FOREACH t IN ARRAY ARRAY['stock_counts', 'stock_count_items'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'business_isolation') THEN
        EXECUTE format(
          'CREATE POLICY business_isolation ON %I FOR ALL TO tillo_app
             USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
             WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))', t);
      END IF;
      -- Ревизию не удаляют: отменяют (status = cancelled), история остаётся
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO tillo_app', t);
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO tillo_app', t || '_id_seq');
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
        EXECUTE format('ALTER SEQUENCE public.%I OWNER TO tillo_app', t || '_id_seq');
      END IF;
    END IF;
  END LOOP;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
