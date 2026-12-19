-- Автоэкспертиза: дела — автомобиль, клиент, эксперт, статус и оплата заключения в общую кассу.
-- Деньги не здесь: оплата — в журнале payments (ref_type 'expertise_case'), долг — в долгах; settled — сколько уже принято.

CREATE TABLE IF NOT EXISTS expertise_cases (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  customer_id INTEGER REFERENCES customers(id),
  expert_id   INTEGER REFERENCES users(id),
  number      TEXT NOT NULL DEFAULT '' CHECK (char_length(number) <= 40),
  received_on DATE NOT NULL,
  car_model   TEXT NOT NULL CHECK (char_length(car_model) BETWEEN 1 AND 120),
  car_year    SMALLINT CHECK (car_year BETWEEN 1950 AND 2100),
  plate       TEXT NOT NULL DEFAULT '' CHECK (char_length(plate) <= 20),
  vin         TEXT NOT NULL DEFAULT '' CHECK (vin = '' OR vin ~ '^[A-HJ-NPR-Z0-9]{17}$'),
  mileage     INTEGER CHECK (mileage BETWEEN 0 AND 5000000),
  owner_name  TEXT NOT NULL DEFAULT '' CHECK (char_length(owner_name) <= 120),
  purpose     TEXT NOT NULL DEFAULT '' CHECK (char_length(purpose) <= 120),
  note        TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  fee         BIGINT NOT NULL DEFAULT 0 CHECK (fee >= 0),
  settled     BIGINT NOT NULL DEFAULT 0 CHECK (settled >= 0 AND settled <= fee),
  status      TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'inspection', 'in_work', 'ready', 'issued', 'cancelled')),
  issued_at   TIMESTAMPTZ,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_expertise_cases_number ON expertise_cases (business_id, lower(number)) WHERE number <> '';
CREATE INDEX IF NOT EXISTS idx_expertise_cases_business ON expertise_cases (business_id, status, id DESC);
CREATE INDEX IF NOT EXISTS idx_expertise_cases_expert ON expertise_cases (business_id, expert_id);
CREATE INDEX IF NOT EXISTS idx_expertise_cases_customer ON expertise_cases (business_id, customer_id);

DO $$
DECLARE
  t TEXT := 'expertise_cases';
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
