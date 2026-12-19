-- 060: общие клиенты и общие баллы в группе бизнесов.
-- • Карточки клиентов остаются у каждого бизнеса свои (лимит долга, скидка, долги — свои). Один человек —
--   один телефон: поиск находит его и в других бизнесах группы, стоп-лист сверяется по телефону.
-- • Общие баллы — баланс группы по телефону (loyalty_group_accounts); правила начисления — у группы.
--   История начислений и списаний остаётся в бизнесе, где это было.
-- • Бизнес группы может прочитать строку своей группы (какие функции включены, правила баллов);
--   менять группу по-прежнему может только сервер в системном режиме.

ALTER TABLE business_groups
  ADD COLUMN IF NOT EXISTS loyalty_on BOOLEAN NOT NULL DEFAULT FALSE,
  ADD COLUMN IF NOT EXISTS earn_pct NUMERIC(4, 1) NOT NULL DEFAULT 0 CHECK (earn_pct BETWEEN 0 AND 30),
  ADD COLUMN IF NOT EXISTS max_redeem_pct INTEGER NOT NULL DEFAULT 50 CHECK (max_redeem_pct BETWEEN 0 AND 100);

CREATE TABLE IF NOT EXISTS loyalty_group_accounts (
  group_id INTEGER NOT NULL REFERENCES business_groups(id) ON DELETE CASCADE,
  phone    TEXT NOT NULL CHECK (phone ~ '^\+998[0-9]{9}$'),
  points   BIGINT NOT NULL DEFAULT 0 CHECK (points >= 0),
  PRIMARY KEY (group_id, phone)
);

-- Группа текущего бизнеса, если в ней включена эта общая функция (иначе NULL)
CREATE OR REPLACE FUNCTION app_group_share(kind TEXT) RETURNS INTEGER
LANGUAGE sql STABLE AS $$
  SELECT g.id FROM businesses b JOIN business_groups g ON g.id = b.group_id
  WHERE b.id = app_business_id() AND kind = ANY (g.shares)
$$;

DO $$
DECLARE
  granted boolean := false;
BEGIN
  ALTER TABLE loyalty_group_accounts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE loyalty_group_accounts FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
      granted := true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'business_groups' AND policyname = 'member_read') THEN
      CREATE POLICY member_read ON business_groups FOR SELECT TO tillo_app
        USING (id = (SELECT b.group_id FROM businesses b WHERE b.id = (SELECT app_business_id())));
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'loyalty_group_accounts' AND policyname = 'group_share') THEN
      CREATE POLICY group_share ON loyalty_group_accounts FOR ALL TO tillo_app
        USING (group_id = (SELECT app_group_share('loyalty')) OR (SELECT app_bypass()))
        WITH CHECK (group_id = (SELECT app_group_share('loyalty')) OR (SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON loyalty_group_accounts TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'loyalty_group_accounts') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.loyalty_group_accounts OWNER TO tillo_app;
    END IF;
    IF granted THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
    END IF;
  END IF;
END $$;
