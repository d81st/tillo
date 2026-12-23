-- Учебный центр: прошлые месяцы не меняются задним числом (учебник, глава 66)

-- До какого месяца начисления записи уже разобраны: прошлые месяцы больше не считаются заново при каждом показе,
-- и новое расписание группы не дописывает начисления за давно закрытый месяц
ALTER TABLE school_enrollments ADD COLUMN IF NOT EXISTS accrued_to DATE CHECK (accrued_to IS NULL OR EXTRACT(DAY FROM accrued_to) = 1);

-- Кто вёл группу и на каких условиях — по месяцам: сменили учителя или ставку в декабре — ноябрьская зарплата прежняя
CREATE TABLE IF NOT EXISTS school_group_pay (
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  group_id    INTEGER NOT NULL REFERENCES school_groups(id) ON DELETE CASCADE,
  -- С какого месяца действует (первое число)
  month       DATE NOT NULL CHECK (EXTRACT(DAY FROM month) = 1),
  teacher_id  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  pay_kind    TEXT NOT NULL CHECK (pay_kind IN ('none', 'percent', 'lesson')),
  pay_value   BIGINT NOT NULL CHECK (pay_value >= 0),
  PRIMARY KEY (group_id, month)
);
CREATE INDEX IF NOT EXISTS idx_school_group_pay_business ON school_group_pay (business_id);
CREATE INDEX IF NOT EXISTS idx_school_group_pay_teacher ON school_group_pay (teacher_id);

-- Нынешние группы: как есть, с самого начала
INSERT INTO school_group_pay (business_id, group_id, month, teacher_id, pay_kind, pay_value)
SELECT business_id, id, '2000-01-01', teacher_id, pay_kind, pay_value FROM school_groups
ON CONFLICT DO NOTHING;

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
  FOREACH t IN ARRAY ARRAY['school_group_pay'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'business_isolation') THEN
        EXECUTE format(
          'CREATE POLICY business_isolation ON %I FOR ALL TO tillo_app
             USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
             WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))', t);
      END IF;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO tillo_app', t);
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
      END IF;
    END IF;
  END LOOP;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
