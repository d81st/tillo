-- 039: «клуб» → «бизнес» в схеме. Проект начинался с игровых клубов, а номер клуба давно означает
-- номер любого бизнеса (салон, магазин, кафе, гостиница). Только переименование: данные, связи и
-- изоляция (RLS) не меняются. Postgres переносит новые имена в индексы, ключи, политики и значения
-- по умолчанию сам; тексты функций и выражения политик переписываем явно.
--   clubs → businesses, club_id → business_id, app_club_id() → app_business_id(),
--   настройка соединения app.club_id → app.business_id, политика club_isolation → business_isolation.

ALTER TABLE clubs RENAME TO businesses;
ALTER SEQUENCE clubs_id_seq RENAME TO businesses_id_seq;

DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT table_name FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'club_id'
  LOOP
    EXECUTE format('ALTER TABLE public.%I RENAME COLUMN club_id TO business_id', r.table_name);
  END LOOP;
END $$;

-- Функция текущего бизнеса: политики и значения по умолчанию ссылаются на неё по oid
ALTER FUNCTION app_club_id() RENAME TO app_business_id;
CREATE OR REPLACE FUNCTION app_business_id() RETURNS integer
  LANGUAGE sql STABLE SET search_path = pg_catalog
  AS $$ SELECT nullif(current_setting('app.business_id', true), '')::integer $$;

-- Триггерные функции (журнал долгов, защита платежей) пишут club_id в тексте
DO $$
DECLARE
  r record;
  def text;
BEGIN
  FOR r IN
    SELECT p.oid FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.prosrc LIKE '%club_id%' AND p.proname <> 'app_business_id'
  LOOP
    def := pg_get_functiondef(r.oid);
    def := replace(def, 'app_club_id', 'app_business_id');
    def := replace(def, 'club_id', 'business_id');
    EXECUTE def;
  END LOOP;
END $$;

-- Политики: новое имя и выражение с новым псевдонимом функции (сама проверка та же)
DO $$
DECLARE
  r record;
  nm text;
BEGIN
  FOR r IN
    SELECT tablename, policyname, qual, with_check FROM pg_policies
    WHERE schemaname = 'public' AND (policyname LIKE '%club%' OR qual LIKE '%club%' OR with_check LIKE '%club%')
  LOOP
    nm := replace(r.policyname, 'club', 'business');
    IF nm <> r.policyname THEN
      EXECUTE format('ALTER POLICY %I ON public.%I RENAME TO %I', r.policyname, r.tablename, nm);
    END IF;
    IF r.qual IS NOT NULL AND r.with_check IS NOT NULL THEN
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s) WITH CHECK (%s)', nm, r.tablename,
        replace(r.qual, 'app_club_id', 'app_business_id'), replace(r.with_check, 'app_club_id', 'app_business_id'));
    ELSIF r.qual IS NOT NULL THEN
      EXECUTE format('ALTER POLICY %I ON public.%I USING (%s)', nm, r.tablename, replace(r.qual, 'app_club_id', 'app_business_id'));
    ELSIF r.with_check IS NOT NULL THEN
      EXECUTE format('ALTER POLICY %I ON public.%I WITH CHECK (%s)', nm, r.tablename, replace(r.with_check, 'app_club_id', 'app_business_id'));
    END IF;
  END LOOP;
END $$;

-- Имена ограничений и индексов (clubs_pkey, *_club_id_fkey, idx_*_club_*). Сначала ограничения:
-- переименование ограничения переименовывает и его индекс
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.conname, t.relname FROM pg_constraint c
    JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = 'public' AND c.conname LIKE '%club%' AND c.conname NOT LIKE '%game_club%'
  LOOP
    EXECUTE format('ALTER TABLE public.%I RENAME CONSTRAINT %I TO %I', r.relname, r.conname,
      replace(replace(r.conname, 'clubs', 'businesses'), 'club', 'business'));
  END LOOP;
  FOR r IN
    SELECT indexname FROM pg_indexes
    WHERE schemaname = 'public' AND indexname LIKE '%club%' AND indexname NOT LIKE '%game_club%'
  LOOP
    EXECUTE format('ALTER INDEX public.%I RENAME TO %I', r.indexname,
      replace(replace(r.indexname, 'clubs', 'businesses'), 'club', 'business'));
  END LOOP;
END $$;

-- Журнал: прежние записи действий над бизнесом под новыми именами (журнал под RLS — системный режим)
SELECT set_config('app.bypass', 'on', true);
UPDATE audit_log SET action = replace(action, 'club_', 'business_') WHERE action LIKE 'platform.club\_%';
UPDATE audit_log SET entity = 'business' WHERE entity = 'club';
SELECT set_config('app.bypass', 'off', true);
