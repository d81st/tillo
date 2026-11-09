-- 045: турниры и чемпионаты клуба.
-- • tournaments — турнир: игра, формат команд (1 — каждый сам за себя, 5 — команды 5×5), взнос, призы, дата, статус.
-- • tournament_teams — участники: команда (или игрок), капитан-клиент, ники игроков, сколько внесено, итоговое место.
-- • tournament_matches — сетка на вылет: раунд, место в раунде, кто с кем, счёт, победитель, MVP, время и точки.
-- Взнос — платёж в кассу смены (payments.source = 'tournament', в выручку «Турниры»),
-- приз деньгами — расход категории «Призы» (наличные — из кассы открытой смены).

CREATE TABLE IF NOT EXISTS tournaments (
  id             SERIAL PRIMARY KEY,
  business_id    INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  name           TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 80),
  game           TEXT NOT NULL DEFAULT '' CHECK (char_length(game) <= 40),
  team_size      INTEGER NOT NULL DEFAULT 1 CHECK (team_size BETWEEN 1 AND 10),
  max_teams      INTEGER CHECK (max_teams IS NULL OR max_teams BETWEEN 2 AND 128),
  entry_fee      BIGINT NOT NULL DEFAULT 0 CHECK (entry_fee BETWEEN 0 AND 100000000),
  prize_fund     BIGINT NOT NULL DEFAULT 0 CHECK (prize_fund BETWEEN 0 AND 1000000000),
  prizes         TEXT NOT NULL DEFAULT '' CHECK (char_length(prizes) <= 300),
  rules          TEXT NOT NULL DEFAULT '' CHECK (char_length(rules) <= 1000),
  starts_at      TIMESTAMPTZ NOT NULL,
  -- registration — набор участников; running — сетка построена, идут матчи; finished — есть победитель
  status         TEXT NOT NULL DEFAULT 'registration' CHECK (status IN ('registration', 'running', 'finished', 'cancelled')),
  winner_team_id INTEGER,
  cancel_reason  TEXT NOT NULL DEFAULT '' CHECK (char_length(cancel_reason) <= 200),
  created_by     INTEGER REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at     TIMESTAMPTZ,
  finished_at    TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_tournaments_business ON tournaments (business_id, starts_at DESC);

CREATE TABLE IF NOT EXISTS tournament_teams (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  name          TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  customer_id   INTEGER REFERENCES customers(id),
  players       TEXT[] NOT NULL DEFAULT '{}' CHECK (cardinality(players) <= 10),
  fee_paid      BIGINT NOT NULL DEFAULT 0 CHECK (fee_paid >= 0),
  seed          INTEGER,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'withdrawn')),
  place         INTEGER CHECK (place IS NULL OR place >= 1),
  created_by    INTEGER REFERENCES users(id),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_tournament_teams_t ON tournament_teams (business_id, tournament_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tournament_team_name ON tournament_teams (tournament_id, lower(name)) WHERE status = 'active';

ALTER TABLE tournaments DROP CONSTRAINT IF EXISTS tournaments_winner_fk;
ALTER TABLE tournaments ADD CONSTRAINT tournaments_winner_fk FOREIGN KEY (winner_team_id) REFERENCES tournament_teams(id);

CREATE TABLE IF NOT EXISTS tournament_matches (
  id            SERIAL PRIMARY KEY,
  business_id   INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  tournament_id INTEGER NOT NULL REFERENCES tournaments(id),
  round         INTEGER NOT NULL CHECK (round >= 1),
  slot          INTEGER NOT NULL CHECK (slot >= 0),
  team1_id      INTEGER REFERENCES tournament_teams(id),
  team2_id      INTEGER REFERENCES tournament_teams(id),
  score1        INTEGER CHECK (score1 IS NULL OR score1 BETWEEN 0 AND 999),
  score2        INTEGER CHECK (score2 IS NULL OR score2 BETWEEN 0 AND 999),
  winner_id     INTEGER REFERENCES tournament_teams(id),
  -- Проход без соперника (в первом раунде участников не хватило до полной сетки)
  bye           BOOLEAN NOT NULL DEFAULT FALSE,
  scheduled_at  TIMESTAMPTZ,
  station_ids   INTEGER[] NOT NULL DEFAULT '{}',
  mvp           TEXT NOT NULL DEFAULT '' CHECK (char_length(mvp) <= 60),
  note          TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 300),
  finished_at   TIMESTAMPTZ,
  updated_by    INTEGER REFERENCES users(id),
  UNIQUE (tournament_id, round, slot)
);
CREATE INDEX IF NOT EXISTS idx_tournament_matches_t ON tournament_matches (business_id, tournament_id);

ALTER TABLE payments ADD COLUMN IF NOT EXISTS tournament_id INTEGER REFERENCES tournaments(id);
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_source_check;
ALTER TABLE payments ADD CONSTRAINT payments_source_check CHECK (source IN ('session', 'sale', 'debt', 'visit', 'stay', 'membership', 'tournament'));

ALTER TABLE expenses DROP CONSTRAINT IF EXISTS expenses_category_check;
ALTER TABLE expenses ADD CONSTRAINT expenses_category_check CHECK (category IN ('purchase', 'salary', 'rent', 'utilities', 'other', 'prize'));
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS tournament_id INTEGER REFERENCES tournaments(id);
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS tournament_team_id INTEGER REFERENCES tournament_teams(id);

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
  FOREACH t IN ARRAY ARRAY['tournaments', 'tournament_teams', 'tournament_matches'] LOOP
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
  END LOOP;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
