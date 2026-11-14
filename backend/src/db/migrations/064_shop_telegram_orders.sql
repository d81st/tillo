-- 064: заказы магазина из Telegram-бота.
-- • business_settings.shop_online_orders — бизнес принимает заказы из каталога через бота.
-- • telegram_links.shop_ids — магазины, куда клиент пришёл по ссылке заказа (t.me/бот?start=m<id>).
-- • shop_orders.source / tg_chat_id — откуда заказ и куда писать клиенту о его судьбе.
-- • telegram_carts — корзина клиента в боте: по одной на магазин. Бот общий для всех бизнесов,
--   поэтому таблица, как и привязки к боту, видна только в системном режиме.

ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS shop_online_orders BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE telegram_links ADD COLUMN IF NOT EXISTS shop_ids INTEGER[] NOT NULL DEFAULT '{}';
ALTER TABLE shop_orders ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'telegram'));
ALTER TABLE shop_orders ADD COLUMN IF NOT EXISTS tg_chat_id BIGINT;
CREATE INDEX IF NOT EXISTS idx_shop_orders_chat ON shop_orders (tg_chat_id, created_at DESC) WHERE tg_chat_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS telegram_carts (
  chat_id      BIGINT NOT NULL,
  business_id  INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  -- [{ "productId": 1, "qty": 2 }]
  items        JSONB NOT NULL DEFAULT '[]',
  fulfillment  TEXT NOT NULL DEFAULT 'pickup' CHECK (fulfillment IN ('pickup', 'delivery')),
  address      TEXT NOT NULL DEFAULT '' CHECK (char_length(address) <= 200),
  -- Бот ждёт от клиента текст: 'address' — адрес доставки
  awaiting     TEXT NOT NULL DEFAULT '' CHECK (awaiting IN ('', 'address')),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, business_id)
);

DO $$
DECLARE
  granted boolean := false;
BEGIN
  ALTER TABLE telegram_carts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE telegram_carts FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
      granted := true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'telegram_carts' AND policyname = 'system_only') THEN
      CREATE POLICY system_only ON telegram_carts FOR ALL TO tillo_app
        USING ((SELECT app_bypass()))
        WITH CHECK ((SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON telegram_carts TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'telegram_carts') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.telegram_carts OWNER TO tillo_app;
    END IF;
    IF granted THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
    END IF;
  END IF;
END $$;
