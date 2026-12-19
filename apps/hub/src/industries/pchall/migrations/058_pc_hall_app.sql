-- 058: облачная часть для приложения ПК-зала («Tillo для клубов» — отдельная программа на компьютерах зала).
-- • club_apps — подключённое приложение: 6-значный код из CRM (15 минут), ключ приложения (в базе — только хеш),
--   когда последний раз выходило на связь, версия. Отключили — ключ больше не действует.
-- • pc_hosts — компьютеры зала, которые прислало приложение: название, зона, характеристики, живой статус.
-- • pc_sessions — завершённые сессии из приложения: время, сумма и чем заплатили. Деньги принимает касса
--   приложения (у неё свои смены), поэтому в смену сайта они не входят, а в отчёты за период — входят.
--   ext_id — номер сессии в приложении: повторная отправка той же сессии ничего не дублирует.

CREATE TABLE IF NOT EXISTS club_apps (
  id             SERIAL PRIMARY KEY,
  business_id    INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  name           TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  token_hash     TEXT UNIQUE,
  pair_code_hash TEXT,
  pair_expires   TIMESTAMPTZ,
  paired_at      TIMESTAMPTZ,
  last_seen_at   TIMESTAMPTZ,
  app_version    TEXT NOT NULL DEFAULT '' CHECK (char_length(app_version) <= 40),
  machine        TEXT NOT NULL DEFAULT '' CHECK (char_length(machine) <= 100),
  revoked_at     TIMESTAMPTZ,
  created_by     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_club_apps_business ON club_apps (business_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_club_apps_pair_code ON club_apps (pair_code_hash) WHERE pair_code_hash IS NOT NULL;

CREATE TABLE IF NOT EXISTS pc_hosts (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  app_id      INTEGER REFERENCES club_apps(id) ON DELETE SET NULL,
  ext_id      TEXT NOT NULL CHECK (char_length(ext_id) BETWEEN 1 AND 64),
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  zone        TEXT NOT NULL DEFAULT '' CHECK (char_length(zone) <= 30),
  specs       TEXT NOT NULL DEFAULT '' CHECK (char_length(specs) <= 120),
  status      TEXT NOT NULL DEFAULT 'offline' CHECK (status IN ('free', 'busy', 'offline', 'service')),
  status_at   TIMESTAMPTZ,
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (business_id, ext_id)
);

CREATE TABLE IF NOT EXISTS pc_sessions (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  app_id        INTEGER REFERENCES club_apps(id) ON DELETE SET NULL,
  ext_id        TEXT NOT NULL CHECK (char_length(ext_id) BETWEEN 1 AND 64),
  pc_id         INTEGER REFERENCES pc_hosts(id) ON DELETE SET NULL,
  pc_name       TEXT NOT NULL DEFAULT '' CHECK (char_length(pc_name) <= 40),
  customer_id   INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  customer_name TEXT NOT NULL DEFAULT '' CHECK (char_length(customer_name) <= 80),
  started_at    TIMESTAMPTZ NOT NULL,
  ended_at      TIMESTAMPTZ NOT NULL,
  minutes       INTEGER NOT NULL CHECK (minutes >= 0),
  amount        BIGINT NOT NULL CHECK (amount >= 0),
  discount      BIGINT NOT NULL DEFAULT 0 CHECK (discount >= 0),
  cash          BIGINT NOT NULL DEFAULT 0 CHECK (cash >= 0),
  card          BIGINT NOT NULL DEFAULT 0 CHECK (card >= 0),
  -- Баланс гостя, бонусы и т.п. — не деньги этого периода
  other         BIGINT NOT NULL DEFAULT 0 CHECK (other >= 0),
  operator      TEXT NOT NULL DEFAULT '' CHECK (char_length(operator) <= 60),
  tariff        TEXT NOT NULL DEFAULT '' CHECK (char_length(tariff) <= 60),
  note          TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  received_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (ended_at >= started_at),
  CHECK (cash + card + other = amount),
  UNIQUE (business_id, ext_id)
);
CREATE INDEX IF NOT EXISTS idx_pc_sessions_ended ON pc_sessions (business_id, ended_at);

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
  FOREACH t IN ARRAY ARRAY['club_apps', 'pc_hosts', 'pc_sessions'] LOOP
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
