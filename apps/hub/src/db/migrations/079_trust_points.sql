-- Баллы доверия: условие «в долг — только после порога». Баллы клиента считаются по его истории (сессии, оплаты,
-- брони, возврат долгов), здесь лежат только настройки бизнеса и ручные поправки администратора.
-- Программа по умолчанию выключена — у существующих бизнесов ничего не меняется.

CREATE TABLE IF NOT EXISTS trust_config (
  business_id      INTEGER PRIMARY KEY REFERENCES businesses(id) DEFAULT app_business_id(),
  on_              BOOLEAN NOT NULL DEFAULT FALSE,
  debt_min         INTEGER NOT NULL DEFAULT 100 CHECK (debt_min BETWEEN 0 AND 1000000),
  -- NULL — уровни и пресеты по умолчанию (в коде); иначе массив {name, min} / {label, points}
  levels           JSONB,
  presets          JSONB,
  -- Веса условий: {"session_paid": 2, ...}; чего нет — вес по умолчанию
  weights          JSONB NOT NULL DEFAULT '{}'::jsonb,
  long_session_min INTEGER NOT NULL DEFAULT 180 CHECK (long_session_min BETWEEN 30 AND 1440),
  offpeak_from     SMALLINT NOT NULL DEFAULT 6 CHECK (offpeak_from BETWEEN 0 AND 23),
  offpeak_to       SMALLINT NOT NULL DEFAULT 16 CHECK (offpeak_to BETWEEN 1 AND 24),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Ручные поправки: подарок за друга, отзыв, штраф за нарушение. Строки не меняются и не удаляются
CREATE TABLE IF NOT EXISTS trust_entries (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  customer_id INTEGER NOT NULL REFERENCES customers(id),
  delta       INTEGER NOT NULL CHECK (delta <> 0 AND delta BETWEEN -100000 AND 100000),
  reason      TEXT NOT NULL CHECK (char_length(reason) BETWEEN 2 AND 200),
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_trust_entries_customer ON trust_entries (business_id, customer_id, created_at DESC);

CREATE OR REPLACE FUNCTION trust_entries_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Записи баллов доверия не меняются и не удаляются: добавьте поправку с обратным знаком';
END $$;
DROP TRIGGER IF EXISTS trg_trust_entries_immutable ON trust_entries;
CREATE TRIGGER trg_trust_entries_immutable BEFORE UPDATE OR DELETE ON trust_entries FOR EACH ROW EXECUTE FUNCTION trust_entries_immutable();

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
  FOREACH t IN ARRAY ARRAY['trust_config', 'trust_entries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'business_isolation') THEN
        EXECUTE format(
          'CREATE POLICY business_isolation ON %I FOR ALL TO tillo_app
             USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
             WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))', t);
      END IF;
      IF t = 'trust_entries' THEN
        EXECUTE format('GRANT SELECT, INSERT ON %I TO tillo_app', t);
      ELSE
        EXECUTE format('GRANT SELECT, INSERT, UPDATE ON %I TO tillo_app', t);
      END IF;
      IF EXISTS (SELECT 1 FROM pg_class WHERE relkind = 'S' AND relname = t || '_id_seq') THEN
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO tillo_app', t || '_id_seq');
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
