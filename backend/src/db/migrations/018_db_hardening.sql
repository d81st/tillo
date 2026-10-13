-- Усиление базы после проверки безопасности:
-- • триггерные функции получают фиксированный search_path — их нельзя «подменить» таблицей
--   или функцией с тем же именем в другой схеме;
-- • публичные роли Supabase (anon, authenticated) теряют любой доступ к таблицам.
--   Приложение ходит в базу только ролью gameclub_app, REST-API Supabase не используется.
--   RLS и так не отдавал им ни строки (политик для них нет), это вторая стена.

DO $$
DECLARE
  f TEXT;
BEGIN
  FOREACH f IN ARRAY ARRAY['debt_ledger_immutable', 'debts_guard', 'debts_to_ledger', 'payments_guard',
                           'payments_to_ledger', 'customers_guard', 'payments_review_default'] LOOP
    IF EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname = 'public' AND p.proname = f AND p.pronargs = 0) THEN
      EXECUTE format('ALTER FUNCTION public.%I() SET search_path = public, pg_temp', f);
    END IF;
  END LOOP;
END $$;

DO $$
DECLARE
  r TEXT;
BEGIN
  FOREACH r IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA public FROM %I', r);
      EXECUTE format('REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM %I', r);
      -- И для таблиц, которые появятся в будущих миграциях
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM %I', r);
      EXECUTE format('ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM %I', r);
    END IF;
  END LOOP;
END $$;
