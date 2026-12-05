-- __LABEL__: записи (дела, заказы) с клиентом, суммой, статусом и оплатой в общую кассу.
-- Деньги не здесь: оплата — в журнале payments (ref_type '__KEY___item'), долг — в долгах; settled — сколько уже принято.

CREATE TABLE IF NOT EXISTS __KEY___items (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  customer_id INTEGER REFERENCES customers(id),
  title       TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  note        TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  amount      BIGINT NOT NULL DEFAULT 0 CHECK (amount >= 0),
  settled     BIGINT NOT NULL DEFAULT 0 CHECK (settled >= 0 AND settled <= amount),
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'in_work', 'done', 'cancelled')),
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx___KEY___items_business ON __KEY___items (business_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx___KEY___items_customer ON __KEY___items (business_id, customer_id);

DO $$
DECLARE
  t TEXT := '__KEY___items';
  granted boolean := false;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app')
     AND NOT pg_has_role(current_user, 'tillo_app', 'SET')
     AND current_user <> 'tillo_app' THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
    granted := true;
  END IF;
  EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
  EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'business_isolation') THEN
      EXECUTE format(
        'CREATE POLICY business_isolation ON %I FOR ALL TO tillo_app
           USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
           WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))', t);
    END IF;
    EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO tillo_app', t);
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO tillo_app', t || '_id_seq');
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
    END IF;
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
