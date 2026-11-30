-- 072: смены кассы приложения ПК-зала на сайте. Касса присылает сданную смену: кто открыл и сдал, наличные
-- на начало, сколько должно быть и сколько пересчитали, расхождение, приход по способам оплаты, сессии,
-- пополнения и выдачи балансов. Смена — справка для владельца: деньги ПК-зала в отчётах уже считаются
-- по сессиям и пополнениям, второй раз смена их не добавляет. ext_id — номер смены в кассе (повтор не дублирует).
CREATE TABLE IF NOT EXISTS pc_shifts (
  id             SERIAL PRIMARY KEY,
  business_id    INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  app_id         INTEGER REFERENCES club_apps(id) ON DELETE SET NULL,
  ext_id         TEXT NOT NULL CHECK (char_length(ext_id) BETWEEN 1 AND 64),
  opened_at      TIMESTAMPTZ NOT NULL,
  closed_at      TIMESTAMPTZ NOT NULL CHECK (closed_at >= opened_at),
  opened_by      TEXT NOT NULL DEFAULT '' CHECK (char_length(opened_by) <= 60),
  closed_by      TEXT NOT NULL DEFAULT '' CHECK (char_length(closed_by) <= 60),
  cash_start     BIGINT NOT NULL DEFAULT 0,
  cash_expected  BIGINT NOT NULL DEFAULT 0,
  cash_counted   BIGINT NOT NULL DEFAULT 0,
  discrepancy    BIGINT NOT NULL DEFAULT 0,
  cash_net       BIGINT NOT NULL DEFAULT 0,
  card_net       BIGINT NOT NULL DEFAULT 0,
  other_net      BIGINT NOT NULL DEFAULT 0,
  refunds        BIGINT NOT NULL DEFAULT 0,
  sessions       INTEGER NOT NULL DEFAULT 0,
  topups         BIGINT NOT NULL DEFAULT 0,
  payouts        BIGINT NOT NULL DEFAULT 0,
  from_balance   BIGINT NOT NULL DEFAULT 0,
  bonuses        BIGINT NOT NULL DEFAULT 0,
  note           TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (business_id, ext_id)
);
CREATE INDEX IF NOT EXISTS idx_pc_shifts_closed ON pc_shifts (business_id, closed_at DESC);
CREATE INDEX IF NOT EXISTS idx_pc_shifts_app ON pc_shifts (app_id);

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
  FOREACH t IN ARRAY ARRAY['pc_shifts'] LOOP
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
  END LOOP;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
