-- 057: онлайн-оплата по QR и фискальный чек — основа с тестовым провайдером.
-- • integrations — подключение бизнеса к провайдеру: у каждого клуба свой мерчант и своя касса.
--   settings — открытые поля (ID мерчанта, сервиса), secrets — ключи, зашифрованные сервером
--   (AES-256-GCM, ключ шифрования — в переменной окружения SECRETS_KEY, в базе его нет).
--   hook_token — часть адреса уведомлений провайдера: по нему сервер находит бизнес без входа.
-- • online_payments — заявка на оплату по QR/ссылке. Оплаченную заявку кассир проводит частью расчёта
--   (payments.method = 'online'); payment_id — одна заявка даёт ровно одну оплату в смене.
-- • fiscal_receipts — очередь чеков в виртуальную кассу: повторы с паузой, возвраты.
-- • foundation_config.online_provider / fiscal_provider заменены таблицей integrations (данных в них нет).

CREATE TABLE IF NOT EXISTS integrations (
  id          SERIAL PRIMARY KEY,
  business_id INTEGER NOT NULL REFERENCES businesses(id) DEFAULT app_business_id(),
  kind        TEXT NOT NULL CHECK (kind IN ('online', 'fiscal')),
  provider    TEXT NOT NULL CHECK (provider ~ '^[a-z]{2,20}$'),
  settings    JSONB NOT NULL DEFAULT '{}'::jsonb,
  secrets     TEXT NOT NULL DEFAULT '' CHECK (char_length(secrets) <= 4000),
  hook_token  TEXT NOT NULL UNIQUE CHECK (char_length(hook_token) BETWEEN 24 AND 64),
  is_active   BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by  INTEGER REFERENCES users(id),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (business_id, kind)
);

ALTER TABLE foundation_config DROP COLUMN IF EXISTS online_provider;
ALTER TABLE foundation_config DROP COLUMN IF EXISTS fiscal_provider;

-- Онлайн-оплата
ALTER TABLE online_payments DROP CONSTRAINT IF EXISTS online_payments_provider_check;
ALTER TABLE online_payments ADD CONSTRAINT online_payments_provider_check CHECK (provider IN ('test', 'click', 'payme', 'uzum'));
ALTER TABLE online_payments DROP CONSTRAINT IF EXISTS online_payments_status_check;
ALTER TABLE online_payments ADD CONSTRAINT online_payments_status_check CHECK (status IN ('pending', 'paid', 'failed', 'cancelled', 'expired'));
ALTER TABLE online_payments DROP CONSTRAINT IF EXISTS online_payments_purpose_check;
ALTER TABLE online_payments ADD CONSTRAINT online_payments_purpose_check
  CHECK (purpose IN ('sale', 'session', 'visit', 'stay', 'order', 'membership', 'tournament', 'other'));
ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS public_token  TEXT UNIQUE;
ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS pay_url       TEXT NOT NULL DEFAULT '' CHECK (char_length(pay_url) <= 1000);
ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS description   TEXT NOT NULL DEFAULT '' CHECK (char_length(description) <= 200);
ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS created_by    INTEGER REFERENCES users(id);
ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS shift_id      INTEGER REFERENCES shifts(id);
ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS payment_id    INTEGER UNIQUE REFERENCES payments(id);
ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS paid_at       TIMESTAMPTZ;
ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS cancelled_at  TIMESTAMPTZ;
ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS expires_at    TIMESTAMPTZ;
ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS error         TEXT NOT NULL DEFAULT '' CHECK (char_length(error) <= 300);
-- Состояние на стороне провайдера (номер и время транзакции и т.п.) — для повторных уведомлений
ALTER TABLE online_payments ADD COLUMN IF NOT EXISTS provider_data JSONB NOT NULL DEFAULT '{}'::jsonb;
CREATE UNIQUE INDEX IF NOT EXISTS uq_online_payments_external ON online_payments (business_id, provider, external_id) WHERE external_id <> '';
CREATE INDEX IF NOT EXISTS idx_online_payments_business ON online_payments (business_id, created_at DESC);

-- Оплата онлайн — отдельный способ в смене (в отчётах — безналичные)
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_method_check;
ALTER TABLE payments ADD CONSTRAINT payments_method_check CHECK (method IN ('cash', 'card', 'transfer', 'online'));
ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_payment_method_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_payment_method_check
  CHECK (payment_method IN ('cash', 'card', 'transfer', 'debt', 'mixed', 'membership', 'online'));
ALTER TABLE sales DROP CONSTRAINT IF EXISTS sales_payment_method_check;
ALTER TABLE sales ADD CONSTRAINT sales_payment_method_check
  CHECK (payment_method IN ('cash', 'card', 'transfer', 'debt', 'mixed', 'membership', 'online'));

-- Фискальные чеки: очередь с повторами
ALTER TABLE fiscal_receipts DROP CONSTRAINT IF EXISTS fiscal_receipts_status_check;
ALTER TABLE fiscal_receipts ADD CONSTRAINT fiscal_receipts_status_check CHECK (status IN ('pending', 'sent', 'done', 'failed', 'cancelled'));
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS kind        TEXT NOT NULL DEFAULT 'sale' CHECK (kind IN ('sale', 'refund'));
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS provider    TEXT NOT NULL DEFAULT '' CHECK (char_length(provider) <= 20);
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS source      TEXT NOT NULL DEFAULT '' CHECK (char_length(source) <= 20);
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS title       TEXT NOT NULL DEFAULT '' CHECK (char_length(title) <= 120);
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS return_id   INTEGER REFERENCES sale_returns(id);
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS refund_of   INTEGER REFERENCES fiscal_receipts(id);
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS total       BIGINT NOT NULL DEFAULT 0 CHECK (total >= 0);
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS cash        BIGINT NOT NULL DEFAULT 0 CHECK (cash >= 0);
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS cashless    BIGINT NOT NULL DEFAULT 0 CHECK (cashless >= 0);
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS lines       JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS attempts    INTEGER NOT NULL DEFAULT 0;
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS next_try_at TIMESTAMPTZ NOT NULL DEFAULT now();
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS done_at     TIMESTAMPTZ;
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS receipt_no  TEXT NOT NULL DEFAULT '' CHECK (char_length(receipt_no) <= 60);
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS created_by  INTEGER REFERENCES users(id);
CREATE INDEX IF NOT EXISTS idx_fiscal_receipts_queue ON fiscal_receipts (next_try_at) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_fiscal_receipts_business ON fiscal_receipts (business_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_fiscal_receipts_sale ON fiscal_receipts (sale_id) WHERE sale_id IS NOT NULL;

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
  ALTER TABLE integrations ENABLE ROW LEVEL SECURITY;
  ALTER TABLE integrations FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'integrations' AND policyname = 'business_isolation') THEN
      CREATE POLICY business_isolation ON integrations FOR ALL TO tillo_app
        USING (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()))
        WITH CHECK (business_id = (SELECT app_business_id()) OR (SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON integrations TO tillo_app;
    GRANT USAGE, SELECT ON SEQUENCE integrations_id_seq TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'integrations') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.integrations OWNER TO tillo_app;
    END IF;
  END IF;
  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
