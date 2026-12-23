-- 097: лицо бизнеса и услуги за доплату (учебник, глава 59; docs/BRANDED_SITES.md, этап 1).
-- business_extras — что подключил бизнесу администратор системы сверх модулей (фирменный стиль и другие услуги).
--   Бизнес видит свои услуги, но включить их себе сам не может: запись — только в системном режиме.
-- business_brand — оформление: адрес страницы (/b/<имя>), цвет из палитры, тексты, фон, логотип. Картинки маленькие
--   (сотни килобайт) и лежат здесь же: страница входа не должна зависеть от внешнего хранилища файлов.

CREATE TABLE IF NOT EXISTS business_extras (
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  extra       TEXT NOT NULL CHECK (extra ~ '^[a-z][a-z_]{1,30}$'),
  since       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  PRIMARY KEY (business_id, extra)
);

CREATE TABLE IF NOT EXISTS business_brand (
  business_id     INTEGER PRIMARY KEY REFERENCES businesses(id) ON DELETE CASCADE DEFAULT app_business_id(),
  slug            TEXT NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,28}[a-z0-9]$'),
  color           TEXT NOT NULL DEFAULT 'blue' CHECK (char_length(color) <= 20),
  title           TEXT NOT NULL DEFAULT '' CHECK (char_length(title) <= 60),
  greeting        TEXT NOT NULL DEFAULT '' CHECK (char_length(greeting) <= 200),
  backdrop        TEXT NOT NULL DEFAULT 'glow' CHECK (char_length(backdrop) <= 20),
  logo            BYTEA CHECK (octet_length(logo) <= 400000),
  logo_mime       TEXT,
  logo_hash       TEXT,
  photo           BYTEA CHECK (octet_length(photo) <= 1000000),
  photo_mime      TEXT,
  photo_hash      TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $$
DECLARE
  granted boolean := false;
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['business_extras', 'business_brand'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
      granted := true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'business_brand' AND policyname = 'business_isolation') THEN
      CREATE POLICY business_isolation ON business_brand FOR ALL TO tillo_app
        USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
        WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'business_extras' AND policyname = 'own_read') THEN
      CREATE POLICY own_read ON business_extras FOR SELECT TO tillo_app USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()));
      CREATE POLICY system_insert ON business_extras FOR INSERT TO tillo_app WITH CHECK ((SELECT app_bypass()));
      CREATE POLICY system_update ON business_extras FOR UPDATE TO tillo_app USING ((SELECT app_bypass())) WITH CHECK ((SELECT app_bypass()));
      CREATE POLICY system_delete ON business_extras FOR DELETE TO tillo_app USING ((SELECT app_bypass()));
    END IF;
    FOREACH t IN ARRAY ARRAY['business_extras', 'business_brand'] LOOP
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO tillo_app', t);
      IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
        EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
      END IF;
    END LOOP;
    IF granted THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
    END IF;
  END IF;
END $$;
