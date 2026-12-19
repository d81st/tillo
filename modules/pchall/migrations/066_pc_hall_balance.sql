-- 066: баланс гостя в приложении ПК-зала.
-- Гость пополняет баланс на кассе приложения и тратит его на время за компьютером. Деньги и баланс решает
-- приложение (оно работает и без интернета), облако хранит то, что приложение прислало:
-- • pc_guests — гость приложения и его баланс на момент последнего события;
-- • pc_topups — пополнения и возвраты остатка: это деньги, принятые или выданные кассой приложения;
-- • pc_sessions.balance — часть сессии, оплаченная с баланса. Эти деньги уже посчитаны при пополнении,
--   поэтому второй раз в выручку не идут.

CREATE TABLE IF NOT EXISTS pc_guests (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  app_id      INTEGER REFERENCES club_apps(id) ON DELETE SET NULL,
  ext_id      TEXT NOT NULL CHECK (char_length(ext_id) BETWEEN 1 AND 64),
  name        TEXT NOT NULL DEFAULT '' CHECK (char_length(name) <= 80),
  phone       TEXT NOT NULL DEFAULT '' CHECK (char_length(phone) <= 30),
  customer_id INTEGER REFERENCES customers(id) ON DELETE SET NULL,
  balance     BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),
  -- Когда приложение последний раз сообщило баланс: более старое событие баланс не перезаписывает
  balance_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (business_id, ext_id)
);

CREATE TABLE IF NOT EXISTS pc_topups (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  app_id      INTEGER REFERENCES club_apps(id) ON DELETE SET NULL,
  ext_id      TEXT NOT NULL CHECK (char_length(ext_id) BETWEEN 1 AND 64),
  guest_id    INTEGER REFERENCES pc_guests(id) ON DELETE SET NULL,
  guest_name  TEXT NOT NULL DEFAULT '' CHECK (char_length(guest_name) <= 80),
  -- topup — гость внёс деньги; refund — кассир вернул гостю остаток
  kind        TEXT NOT NULL DEFAULT 'topup' CHECK (kind IN ('topup', 'refund')),
  amount      BIGINT NOT NULL CHECK (amount > 0),
  -- Начислено сверху бесплатно (акция «пополни на 100 — получи 110»)
  bonus       BIGINT NOT NULL DEFAULT 0 CHECK (bonus >= 0),
  cash        BIGINT NOT NULL DEFAULT 0 CHECK (cash >= 0),
  card        BIGINT NOT NULL DEFAULT 0 CHECK (card >= 0),
  other       BIGINT NOT NULL DEFAULT 0 CHECK (other >= 0),
  operator    TEXT NOT NULL DEFAULT '' CHECK (char_length(operator) <= 60),
  note        TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 200),
  at          TIMESTAMPTZ NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK (cash + card + other = amount),
  CHECK (kind = 'topup' OR bonus = 0),
  UNIQUE (business_id, ext_id)
);
CREATE INDEX IF NOT EXISTS idx_pc_topups_at ON pc_topups (business_id, at);

ALTER TABLE pc_sessions ADD COLUMN IF NOT EXISTS balance BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0);
ALTER TABLE pc_sessions ADD COLUMN IF NOT EXISTS guest_id INTEGER REFERENCES pc_guests(id) ON DELETE SET NULL;

-- Сумма сессии теперь складывается из денег и баланса гостя
DO $$
DECLARE
  c TEXT;
BEGIN
  FOR c IN
    SELECT conname FROM pg_constraint
    WHERE conrelid = 'public.pc_sessions'::regclass AND contype = 'c' AND conname <> 'pc_sessions_money_check'
      AND pg_get_constraintdef(oid) LIKE '%cash + card%'
  LOOP
    EXECUTE format('ALTER TABLE pc_sessions DROP CONSTRAINT %I', c);
  END LOOP;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'public.pc_sessions'::regclass AND conname = 'pc_sessions_money_check') THEN
    ALTER TABLE pc_sessions ADD CONSTRAINT pc_sessions_money_check CHECK (cash + card + other + balance = amount);
  END IF;
END $$;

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
  FOREACH t IN ARRAY ARRAY['pc_guests', 'pc_topups'] LOOP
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
