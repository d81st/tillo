-- 061: общий каталог группы бизнесов.
-- • catalog_cards — карточка товара группы: название, категория, единица, штрихкод, ИКПУ, на вес, продаётся ли, цена.
-- • products.card_id — товар бизнеса связан с карточкой группы; остатки, себестоимость, порог, видимость —
--   у каждого бизнеса свои. own_price — бизнес поставил свою цену, цена группы на него не действует.
-- • Выключили общий каталог или бизнес вышел из группы — связь снимается, товары остаются товарами бизнеса.

CREATE TABLE IF NOT EXISTS catalog_cards (
  id          SERIAL PRIMARY KEY,
  group_id    INTEGER NOT NULL REFERENCES business_groups(id) ON DELETE CASCADE,
  name        TEXT NOT NULL CHECK (char_length(name) BETWEEN 1 AND 60),
  price       INTEGER NOT NULL DEFAULT 0 CHECK (price >= 0),
  category    TEXT NOT NULL DEFAULT '' CHECK (char_length(category) <= 40),
  unit        TEXT NOT NULL DEFAULT 'pcs',
  barcode     TEXT NOT NULL DEFAULT '' CHECK (char_length(barcode) <= 40),
  ikpu        TEXT NOT NULL DEFAULT '' CHECK (char_length(ikpu) <= 17),
  by_weight   BOOLEAN NOT NULL DEFAULT FALSE,
  for_sale    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_catalog_cards_group ON catalog_cards (group_id);

ALTER TABLE products ADD COLUMN IF NOT EXISTS card_id INTEGER REFERENCES catalog_cards(id) ON DELETE SET NULL;
ALTER TABLE products ADD COLUMN IF NOT EXISTS own_price BOOLEAN NOT NULL DEFAULT FALSE;
CREATE INDEX IF NOT EXISTS idx_products_card ON products (card_id) WHERE card_id IS NOT NULL;

DO $$
DECLARE
  granted boolean := false;
BEGIN
  ALTER TABLE catalog_cards ENABLE ROW LEVEL SECURITY;
  ALTER TABLE catalog_cards FORCE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    IF NOT pg_has_role(current_user, 'tillo_app', 'SET') AND current_user <> 'tillo_app' THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
      granted := true;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'catalog_cards' AND policyname = 'group_share') THEN
      CREATE POLICY group_share ON catalog_cards FOR ALL TO tillo_app
        USING (group_id = (SELECT app_group_share('catalog')) OR (SELECT app_bypass()))
        WITH CHECK (group_id = (SELECT app_group_share('catalog')) OR (SELECT app_bypass()));
    END IF;
    GRANT SELECT, INSERT, UPDATE, DELETE ON catalog_cards TO tillo_app;
    GRANT USAGE, SELECT ON SEQUENCE catalog_cards_id_seq TO tillo_app;
    IF (SELECT tableowner FROM pg_tables WHERE schemaname = 'public' AND tablename = 'catalog_cards') IS DISTINCT FROM 'tillo_app' THEN
      ALTER TABLE public.catalog_cards OWNER TO tillo_app;
    END IF;
    IF granted THEN
      EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
    END IF;
  END IF;
END $$;
