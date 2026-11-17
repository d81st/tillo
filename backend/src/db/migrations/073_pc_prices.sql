-- 073: цены ПК-зала задаёт владелец на сайте, касса приложения забирает их сама.
-- • pc_prices — один прайс на бизнес: тарифы зон (цена часа и другая цена в часть суток) и пакеты
--   («3 часа», «ночь до 08:00»). version растёт при каждом сохранении: касса видит в ответе на обмен,
--   что прайс новее её, и забирает его. У пакета — постоянный key: по нему касса узнаёт свой пакет.
-- • club_apps.reported_prices — цены, которые касса прислала о себе: на сайте их можно взять как основу.
CREATE TABLE IF NOT EXISTS pc_prices (
  business_id  INTEGER PRIMARY KEY REFERENCES businesses(id) DEFAULT app_business_id(),
  tariffs      JSONB NOT NULL DEFAULT '[]',
  packages     JSONB NOT NULL DEFAULT '[]',
  version      INTEGER NOT NULL DEFAULT 1,
  updated_by   INTEGER REFERENCES users(id),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pc_prices_updated_by ON pc_prices (updated_by);

ALTER TABLE club_apps ADD COLUMN IF NOT EXISTS reported_prices JSONB;

DO $$
DECLARE
  granted boolean := false;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app')
     AND NOT pg_has_role(current_user, 'tillo_app', 'SET')
     AND current_user <> 'tillo_app' THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
    granted := true;
  END IF;
  ALTER TABLE pc_prices ENABLE ROW LEVEL SECURITY;
  ALTER TABLE pc_prices FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'pc_prices' AND policyname = 'business_isolation') THEN
      CREATE POLICY business_isolation ON pc_prices FOR ALL TO tillo_app
        USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
        WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE ON pc_prices TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'pc_prices') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.pc_prices OWNER TO tillo_app;
    END IF;
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
