-- 068: онлайн-пополнение баланса гостя ПК-зала (Click / Payme / тестовый провайдер).
-- Касса зала просит у облака ссылку на оплату для гостя, гость платит по QR в приложении банка, провайдер
-- сообщает облаку — заявка «оплачено». Касса забирает оплаченные заявки и зачисляет деньги на баланс
-- (баланс живёт в кассе: она работает и без интернета). applied_at — касса подтвердила зачисление.
-- Сама оплата — обычная заявка online_payments; здесь только связь заявки с гостем приложения.
CREATE TABLE IF NOT EXISTS pc_online_topups (
  id                SERIAL PRIMARY KEY,
  business_id       INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  app_id            INTEGER REFERENCES club_apps(id) ON DELETE SET NULL,
  online_payment_id INTEGER NOT NULL UNIQUE REFERENCES online_payments(id),
  guest_ext         TEXT NOT NULL CHECK (char_length(guest_ext) BETWEEN 1 AND 64),
  guest_name        TEXT NOT NULL DEFAULT '' CHECK (char_length(guest_name) <= 80),
  amount            BIGINT NOT NULL CHECK (amount > 0),
  applied_at        TIMESTAMPTZ,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_pc_online_topups_wait ON pc_online_topups (business_id) WHERE applied_at IS NULL;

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
  FOREACH t IN ARRAY ARRAY['pc_online_topups'] LOOP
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
