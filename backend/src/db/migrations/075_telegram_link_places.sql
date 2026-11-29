-- Ядро + модули, шаг 3: разделы бота живут в своих модулях.
-- «Куда клиент пришёл по ссылке» (салон — запись, магазин — заказ) — одна общая таблица ядра «модуль + бизнес»
-- вместо колонок под каждую отрасль в telegram_links. Старые колонки salon_ids и shop_ids больше не читаются;
-- их содержимое переносится сюда, сами колонки удалим отдельной миграцией позже.
CREATE TABLE IF NOT EXISTS telegram_link_places (
  chat_id     BIGINT NOT NULL REFERENCES telegram_links(chat_id) ON DELETE CASCADE,
  module      TEXT NOT NULL CHECK (module ~ '^[a-z][a-z0-9_]{0,31}$'),
  business_id INTEGER NOT NULL REFERENCES businesses(id) ON DELETE CASCADE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (chat_id, module, business_id)
);

INSERT INTO telegram_link_places (chat_id, module, business_id)
SELECT t.chat_id, 'salon', x FROM telegram_links t, unnest(t.salon_ids) x
WHERE EXISTS (SELECT 1 FROM businesses b WHERE b.id = x)
ON CONFLICT DO NOTHING;

INSERT INTO telegram_link_places (chat_id, module, business_id)
SELECT t.chat_id, 'shop', x FROM telegram_links t, unnest(t.shop_ids) x
WHERE EXISTS (SELECT 1 FROM businesses b WHERE b.id = x)
ON CONFLICT DO NOTHING;

-- Как и telegram_links: таблица общая для всех бизнесов, роль приложения видит её только в системном режиме
ALTER TABLE telegram_link_places ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'telegram_link_places' AND policyname = 'system_only') THEN
      CREATE POLICY system_only ON telegram_link_places FOR ALL TO tillo_app
        USING ((SELECT app_bypass()))
        WITH CHECK ((SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON telegram_link_places TO tillo_app;
  END IF;
END $$;
