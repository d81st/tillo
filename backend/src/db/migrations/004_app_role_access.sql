-- 004: доступ для отдельной роли приложения (Supabase).
-- Если приложение ходит в базу ролью gameclub_app (не владелец таблиц), то:
--  * все таблицы public закрыты RLS — чтобы их не было видно через публичный REST API Supabase;
--  * у gameclub_app есть политика полного доступа и права на таблицы и последовательности.
-- В базах без этой роли (локальная разработка, тесты) миграция только включает RLS —
-- владелец таблиц RLS не ограничен, поэтому приложение работает как раньше.
DO $$
DECLARE
  t record;
  has_role boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gameclub_app');
BEGIN
  FOR t IN
    SELECT c.relname
    FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t.relname);
    IF has_role THEN
      IF NOT EXISTS (
        SELECT 1 FROM pg_policies
        WHERE schemaname = 'public' AND tablename = t.relname AND policyname = 'app_full_access'
      ) THEN
        EXECUTE format(
          'CREATE POLICY app_full_access ON public.%I FOR ALL TO gameclub_app USING (true) WITH CHECK (true)',
          t.relname
        );
      END IF;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO gameclub_app', t.relname);
    END IF;
  END LOOP;
  IF has_role THEN
    EXECUTE 'GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO gameclub_app';
  END IF;
END $$;
