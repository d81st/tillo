-- Нумерация документов: настройка рядов номеров (шаблон, когда счёт начинается заново, строгий режим).
-- Ряд объявляет отрасль в коде (например, дела автоэкспертизы); строка здесь есть только у тех бизнесов,
-- которые изменили настройку, — у остальных действует умолчание ряда.

CREATE TABLE IF NOT EXISTS numbering_config (
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  series      TEXT NOT NULL CHECK (series ~ '^[a-z][a-z0-9_]{1,31}$'),
  pattern     TEXT NOT NULL CHECK (char_length(pattern) BETWEEN 3 AND 40),
  reset       TEXT NOT NULL CHECK (reset IN ('day', 'month', 'year', 'never')),
  strict      BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, series)
);

DO $$
DECLARE
  t TEXT := 'numbering_config';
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
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
    END IF;
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
