-- Подарочный сертификат салона: сумма вперёд.
-- Продажа — предоплата в кассу (payments.source = 'membership', как абонемент).
-- На визите списывается остаток сертификата, повторно деньги за эту сумму не берутся.

CREATE TABLE IF NOT EXISTS salon_gift_cards (
  id                 SERIAL PRIMARY KEY,
  business_id        INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  code               TEXT NOT NULL CHECK (char_length(code) BETWEEN 6 AND 12),
  amount             BIGINT NOT NULL CHECK (amount > 0),
  balance            BIGINT NOT NULL CHECK (balance >= 0),
  buyer_customer_id  INTEGER REFERENCES customers(id),
  recipient_name     TEXT NOT NULL DEFAULT '' CHECK (char_length(recipient_name) <= 80),
  expires_at         TIMESTAMPTZ,
  status             TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'cancelled')),
  shift_id           INTEGER REFERENCES shifts(id),
  sold_by            INTEGER REFERENCES users(id),
  sold_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  cancelled_by       INTEGER REFERENCES users(id),
  cancelled_at       TIMESTAMPTZ,
  cancel_reason      TEXT NOT NULL DEFAULT '' CHECK (char_length(cancel_reason) <= 200),
  refund_amount      BIGINT NOT NULL DEFAULT 0 CHECK (refund_amount >= 0)
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_salon_gift_code ON salon_gift_cards (business_id, code);
CREATE INDEX IF NOT EXISTS idx_salon_gift_buyer ON salon_gift_cards (business_id, buyer_customer_id);

ALTER TABLE visits
  ADD COLUMN IF NOT EXISTS gift_card_id INTEGER REFERENCES salon_gift_cards(id),
  ADD COLUMN IF NOT EXISTS gift_amount BIGINT NOT NULL DEFAULT 0;
ALTER TABLE payments ADD COLUMN IF NOT EXISTS salon_gift_id INTEGER REFERENCES salon_gift_cards(id);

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
  FOREACH t IN ARRAY ARRAY['salon_gift_cards'] LOOP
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
