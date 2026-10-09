-- Telegram-бот для клиентов: клиент делится своим номером (Telegram подтверждает, что номер его),
-- по номеру бот находит его в базах клубов и показывает долги, историю и шлёт напоминания.
-- Привязка — к номеру, а не к клубу: у одного человека могут быть долги в разных клубах.
CREATE TABLE IF NOT EXISTS telegram_links (
  chat_id         BIGINT PRIMARY KEY,
  tg_user_id      BIGINT NOT NULL,
  phone           TEXT NOT NULL,
  first_name      TEXT NOT NULL DEFAULT '',
  linked_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- Уведомления (по умолчанию — стандартный набор, клиент меняет в боте)
  notify_weekly   BOOLEAN NOT NULL DEFAULT TRUE,
  weekly_dow      SMALLINT NOT NULL DEFAULT 1 CHECK (weekly_dow BETWEEN 1 AND 7), -- 1 — понедельник
  notify_monthly  BOOLEAN NOT NULL DEFAULT TRUE,
  notify_due      BOOLEAN NOT NULL DEFAULT TRUE,
  notify_changes  BOOLEAN NOT NULL DEFAULT TRUE,
  notify_hour     SMALLINT NOT NULL DEFAULT 10 CHECK (notify_hour BETWEEN 0 AND 23),
  -- Что уже отправлено: не шлём одно и то же дважды
  last_weekly_on  DATE,
  last_monthly_on DATE,
  last_due_on     DATE,
  last_ledger_id  BIGINT NOT NULL DEFAULT 0,
  -- Клиент заблокировал бота — не пишем, пока снова не нажмёт /start
  blocked_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_telegram_links_phone ON telegram_links (phone);

-- Таблица общая для всех клубов: роль приложения видит её только в системном режиме (бот, рассылка)
ALTER TABLE telegram_links ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gameclub_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'telegram_links' AND policyname = 'system_only') THEN
      CREATE POLICY system_only ON telegram_links FOR ALL TO gameclub_app
        USING ((SELECT app_bypass()))
        WITH CHECK ((SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON telegram_links TO gameclub_app;
  END IF;
END $$;
