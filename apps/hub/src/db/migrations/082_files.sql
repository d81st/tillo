-- Вложения: фото и документы, приложенные к делу отрасли (ref_type + ref_id — как «за что платят» в оплатах).
-- В базе — только описание и ключ на складе; байты лежат в объектном хранилище (Supabase Storage / папка при разработке).
-- Одинаковый файл к одному делу второй раз не приложить (sha256); удалённые остаются для разбора споров (deleted_at).

CREATE TABLE IF NOT EXISTS files (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  ref_type    TEXT NOT NULL CHECK (ref_type ~ '^[a-z][a-z0-9_]{1,31}$'),
  ref_id      INTEGER NOT NULL,
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  mime        TEXT NOT NULL CHECK (mime IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  size        INTEGER NOT NULL CHECK (size BETWEEN 100 AND 8388608),
  sha256      TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  storage_key TEXT NOT NULL CHECK (char_length(storage_key) <= 200),
  caption     TEXT NOT NULL DEFAULT '' CHECK (char_length(caption) <= 200),
  position    INTEGER NOT NULL DEFAULT 0,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at  TIMESTAMPTZ,
  deleted_by  INTEGER REFERENCES users(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_files_ref_sha ON files (business_id, ref_type, ref_id, sha256) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS idx_files_ref ON files (business_id, ref_type, ref_id, position, id) WHERE deleted_at IS NULL;

DO $$
DECLARE
  t TEXT := 'files';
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
