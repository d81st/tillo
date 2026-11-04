-- 032: роль приложения владеет таблицами, но изоляция клубов остаётся.
-- Владелец таблицы обычно обходит RLS. tillo_app не суперпользователь и без BYPASSRLS,
-- а FORCE ROW LEVEL SECURITY заставляет политики действовать и на владельца.
-- Тогда Render может менять схему (ALTER), а запросы без app.club_id чужие клубы не видят.

DO $$
DECLARE
  t text;
  fn regprocedure;
  granted boolean := false;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app') THEN
    RAISE NOTICE 'роли tillo_app нет — владение не переносим';
    RETURN;
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'tillo_app' AND (rolsuper OR rolbypassrls)) THEN
    RAISE EXCEPTION 'tillo_app обходит RLS — владение таблицами отдавать нельзя';
  END IF;

  EXECUTE 'GRANT USAGE, CREATE ON SCHEMA public TO tillo_app';
  -- Смена владельца требует SET ROLE, а не только членства в роли
  IF NOT pg_has_role(current_user, 'tillo_app', 'SET') THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET TRUE';
    granted := true;
  END IF;

  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'r'
  LOOP
    EXECUTE format('ALTER TABLE public.%I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE public.%I OWNER TO tillo_app', t);
  END LOOP;

  FOR t IN
    SELECT c.relname
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind = 'S'
  LOOP
    EXECUTE format('ALTER SEQUENCE public.%I OWNER TO tillo_app', t);
  END LOOP;

  FOR fn IN
    SELECT p.oid::regprocedure
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
  LOOP
    EXECUTE format('ALTER FUNCTION %s OWNER TO tillo_app', fn);
  END LOOP;

  IF granted THEN
    EXECUTE 'GRANT tillo_app TO CURRENT_USER WITH INHERIT TRUE, SET FALSE';
  END IF;
END $$;
