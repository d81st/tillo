-- 071: настройки учебного центра и напоминания родителям об оплате.
-- • school_settings — раз в месяц, в выбранное число (с 10:00 по времени бизнеса), должникам напоминание
--   в Telegram; сообщения о пропусках можно выключить.
-- • school_reminders — кому за какой месяц уже напомнили: одно напоминание на запись в месяц.
CREATE TABLE IF NOT EXISTS school_settings (
  business_id    INTEGER PRIMARY KEY REFERENCES businesses(id) DEFAULT app_business_id(),
  remind_day     INTEGER NOT NULL DEFAULT 5 CHECK (remind_day = 0 OR remind_day BETWEEN 1 AND 28),
  notify_absent  BOOLEAN NOT NULL DEFAULT true,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS school_reminders (
  id             SERIAL PRIMARY KEY,
  business_id    INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  enrollment_id  INTEGER NOT NULL REFERENCES school_enrollments(id) ON DELETE CASCADE,
  month          DATE NOT NULL,
  sent_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (enrollment_id, month)
);
CREATE INDEX IF NOT EXISTS idx_school_reminders_business ON school_reminders (business_id);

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
  FOREACH t IN ARRAY ARRAY['school_settings', 'school_reminders'] LOOP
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
      IF t = 'school_reminders' THEN
        EXECUTE 'GRANT USAGE, SELECT ON SEQUENCE school_reminders_id_seq TO tillo_app';
      END IF;
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
      END IF;
    END IF;
  END LOOP;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
