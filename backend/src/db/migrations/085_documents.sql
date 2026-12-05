-- Документы по шаблону: свой шаблон .docx у бизнеса (небольшой файл — лежит в базе, а не на складе файлов, чтобы работать
-- без ключей хранилища) и журнал выдач: когда, кто и по какому содержимому выдал документ. Выданный документ потом
-- можно сверить с текущими данными: изменились — «изменено после выдачи».

CREATE TABLE IF NOT EXISTS document_templates (
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  kind        TEXT NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{1,39}$'),
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 120),
  size        INTEGER NOT NULL CHECK (size BETWEEN 100 AND 2097152),
  sha256      TEXT NOT NULL CHECK (sha256 ~ '^[0-9a-f]{64}$'),
  content     BYTEA NOT NULL,
  version     INTEGER NOT NULL DEFAULT 1,
  uploaded_by INTEGER REFERENCES users(id),
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (business_id, kind)
);

CREATE TABLE IF NOT EXISTS document_issues (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  kind          TEXT NOT NULL CHECK (kind ~ '^[a-z][a-z0-9_]{1,39}$'),
  ref_id        INTEGER NOT NULL,
  content_hash  TEXT NOT NULL CHECK (content_hash ~ '^[0-9a-f]{64}$'),
  template_sha  TEXT CHECK (template_sha IS NULL OR template_sha ~ '^[0-9a-f]{64}$'),
  issued_by     INTEGER REFERENCES users(id),
  issued_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_document_issues_ref ON document_issues (business_id, kind, ref_id, id DESC);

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
  FOREACH t IN ARRAY ARRAY['document_templates', 'document_issues'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'business_isolation') THEN
        EXECUTE format(
          'CREATE POLICY business_isolation ON %I FOR ALL TO tillo_app
             USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
             WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))', t);
      END IF;
      IF t = 'document_issues' THEN
        EXECUTE format('GRANT SELECT, INSERT ON %I TO tillo_app', t);
        EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO tillo_app', t || '_id_seq');
      ELSE
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO tillo_app', t);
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
