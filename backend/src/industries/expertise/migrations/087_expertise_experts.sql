-- Эксперты автоэкспертизы: список подписантов. Эксперт может быть просто именем (без входа в систему, как в AvtoExpert Pro) или
-- привязан к сотруднику с ролью «Эксперт» (тогда он видит свои дела). В деле: signer_id — кто подписывает заключение (имя идёт в
-- документ); expert_id остаётся сотрудником, который видит дело (у эксперта «только по имени» его нет).

CREATE TABLE IF NOT EXISTS expertise_experts (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  user_id     INTEGER REFERENCES users(id),
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_expertise_experts_name ON expertise_experts (business_id, lower(name));
CREATE UNIQUE INDEX IF NOT EXISTS uq_expertise_experts_user ON expertise_experts (business_id, user_id) WHERE user_id IS NOT NULL;

ALTER TABLE expertise_cases ADD COLUMN IF NOT EXISTS signer_id INTEGER REFERENCES expertise_experts(id);
CREATE INDEX IF NOT EXISTS idx_expertise_cases_signer ON expertise_cases (business_id, signer_id);

DO $$
DECLARE
  t TEXT := 'expertise_experts';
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
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO tillo_app', t);
    EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO tillo_app', t || '_id_seq');
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = t) IS DISTINCT FROM 'tillo_app' THEN
      EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
    END IF;
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;

-- Дела, где эксперт был указан (сотрудником), получают профиль эксперта с тем же именем и привязкой к сотруднику
INSERT INTO expertise_experts (business_id, name, user_id)
SELECT DISTINCT c.business_id, COALESCE(NULLIF(u.full_name, ''), u.username), c.expert_id
FROM expertise_cases c JOIN users u ON u.id = c.expert_id
WHERE c.expert_id IS NOT NULL
ON CONFLICT DO NOTHING;
UPDATE expertise_cases c SET signer_id = e.id
FROM expertise_experts e
WHERE c.signer_id IS NULL AND c.expert_id IS NOT NULL AND e.business_id = c.business_id AND e.user_id = c.expert_id;
