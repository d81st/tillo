-- 043: зарплата сотрудников — начисление за месяц и выплаты.
-- • staff_pay — ставки сотрудника: оклад в месяц и оплата за смену (за каждую открытую им смену).
--   Отдельно от users: ставки видит и меняет только тот, у кого право «Зарплата сотрудников».
-- • payroll_entries — что записали за месяц: премия, штраф, аванс, выплата.
--   Аванс и выплата — это деньги: расход «Зарплата» (наличные — из кассы открытой смены, или перевод).
--   Отменённая запись остаётся в истории (voided_at), её расход удаляется вместе с ней.
-- Начислено = оклад + смены × ставка + процент мастера с оплаченных визитов + премии − штрафы;
-- к выплате = начислено − авансы − выплаты. Считается на лету, ничего не «закрывается».

CREATE TABLE IF NOT EXISTS staff_pay (
  user_id      INTEGER PRIMARY KEY REFERENCES users(id),
  business_id  INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  monthly      BIGINT NOT NULL DEFAULT 0 CHECK (monthly BETWEEN 0 AND 1000000000),
  per_shift    BIGINT NOT NULL DEFAULT 0 CHECK (per_shift BETWEEN 0 AND 100000000),
  updated_by   INTEGER REFERENCES users(id),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_staff_pay_business ON staff_pay (business_id);

CREATE TABLE IF NOT EXISTS payroll_entries (
  id           SERIAL PRIMARY KEY,
  business_id  INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  user_id      INTEGER NOT NULL REFERENCES users(id),
  -- Месяц, к которому относится запись: первое число
  period       DATE NOT NULL CHECK (EXTRACT(DAY FROM period) = 1),
  kind         TEXT NOT NULL CHECK (kind IN ('bonus', 'penalty', 'advance', 'payout')),
  amount       BIGINT NOT NULL CHECK (amount BETWEEN 1 AND 1000000000),
  method       TEXT CHECK (method IN ('cash', 'card')),
  expense_id   INTEGER REFERENCES expenses(id),
  shift_id     INTEGER REFERENCES shifts(id),
  note         TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  created_by   INTEGER REFERENCES users(id),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  voided_at    TIMESTAMPTZ,
  voided_by    INTEGER REFERENCES users(id),
  -- Деньги (аванс, выплата) — всегда со способом; премия и штраф — без
  CONSTRAINT payroll_entries_method CHECK ((kind IN ('advance', 'payout')) = (method IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS idx_payroll_entries_business ON payroll_entries (business_id, period, user_id);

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
  FOREACH t IN ARRAY ARRAY['staff_pay', 'payroll_entries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'business_isolation') THEN
        EXECUTE format(
          'CREATE POLICY business_isolation ON %I FOR ALL TO tillo_app
             USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
             WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))', t);
      END IF;
      -- Записи не удаляют — отменяют (voided_at)
      EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO tillo_app', t);
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
      END IF;
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    GRANT USAGE, SELECT ON SEQUENCE payroll_entries_id_seq TO tillo_app;
    IF (SELECT pg_get_userbyid(relowner) FROM pg_class WHERE relname = 'payroll_entries_id_seq') IS DISTINCT FROM 'tillo_app' THEN
      ALTER SEQUENCE public.payroll_entries_id_seq OWNER TO tillo_app;
    END IF;
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
