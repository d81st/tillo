-- 006: много клубов в одной базе.
-- * clubs — клубы; у каждого свой владелец, сотрудники, клиенты, деньги и настройки.
-- * У каждой рабочей таблицы колонка club_id. По умолчанию она берётся из настройки
--   соединения app.club_id, которую сервер ставит по токену входа — клиент её задать не может.
-- * Изоляция на уровне базы (RLS): роль приложения видит и меняет только строки своего клуба.
--   Вход, обновление токена и действия суперадмина идут в «системном» режиме (app.bypass = on),
--   который сервер включает только для этих конкретных запросов.
-- * Суперадмин (role = 'superadmin', club_id IS NULL) регистрирует клубы, но не видит их данных.

CREATE TABLE IF NOT EXISTS clubs (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'blocked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  blocked_at TIMESTAMPTZ
);

-- Существующие данные становятся первым клубом
INSERT INTO clubs (name)
SELECT COALESCE((SELECT name FROM business_settings ORDER BY id LIMIT 1), 'Game Club')
WHERE NOT EXISTS (SELECT 1 FROM clubs);

-- Текущий клуб соединения и системный режим
CREATE OR REPLACE FUNCTION app_club_id() RETURNS integer
  LANGUAGE sql STABLE SET search_path = pg_catalog
  AS $$ SELECT nullif(current_setting('app.club_id', true), '')::integer $$;

CREATE OR REPLACE FUNCTION app_bypass() RETURNS boolean
  LANGUAGE sql STABLE SET search_path = pg_catalog
  AS $$ SELECT coalesce(current_setting('app.bypass', true), '') = 'on' $$;

-- club_id во всех рабочих таблицах: существующие строки — первому клубу
DO $$
DECLARE
  t text;
  first_club integer := (SELECT min(id) FROM clubs);
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'audit_log', 'business_settings', 'cash_movements', 'customers', 'debts', 'expenses',
    'packages', 'payments', 'products', 'rate_plans', 'sale_items', 'sales', 'sessions',
    'shifts', 'stations', 'stock_moves', 'users', 'refresh_tokens'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ADD COLUMN IF NOT EXISTS club_id INTEGER REFERENCES clubs(id)', t);
    EXECUTE format('UPDATE public.%I SET club_id = %s WHERE club_id IS NULL', t, first_club);
    EXECUTE format('ALTER TABLE public.%I ALTER COLUMN club_id SET DEFAULT public.app_club_id()', t);
    EXECUTE format('CREATE INDEX IF NOT EXISTS %I ON public.%I (club_id)', 'idx_' || t || '_club', t);
    -- У суперадмина и его токенов клуба нет; у всего остального club_id обязателен
    IF t NOT IN ('users', 'refresh_tokens') THEN
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN club_id SET NOT NULL', t);
    END IF;
  END LOOP;
END $$;

-- Настройки: по строке на клуб (раньше — одна строка id = 1)
ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_id_check;
ALTER TABLE business_settings ALTER COLUMN id DROP DEFAULT;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_business_settings_club ON business_settings (club_id);

-- Одна открытая смена — в каждом клубе, а не на всю базу
DROP INDEX IF EXISTS uniq_open_shift;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_open_shift_club ON shifts (club_id) WHERE status = 'open';

-- Пользователи: суперадмин, один владелец на клуб, логин уникален во всей системе, смена временного пароля
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('superadmin', 'owner', 'admin', 'operator'));
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_club_role_check;
ALTER TABLE users ADD CONSTRAINT users_club_role_check CHECK ((role = 'superadmin') = (club_id IS NULL));
ALTER TABLE users ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_owner_per_club ON users (club_id) WHERE role = 'owner';
CREATE UNIQUE INDEX IF NOT EXISTS uniq_username_lower ON users (lower(username));

-- RLS: вместо «полного доступа» из 004 — только строки своего клуба
ALTER TABLE clubs ENABLE ROW LEVEL SECURITY;
DO $$
DECLARE
  t text;
  has_role boolean := EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gameclub_app');
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'audit_log', 'business_settings', 'cash_movements', 'customers', 'debts', 'expenses',
    'packages', 'payments', 'products', 'rate_plans', 'sale_items', 'sales', 'sessions',
    'shifts', 'stations', 'stock_moves', 'users', 'refresh_tokens', 'clubs'
  ] LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS app_full_access ON public.%I', t);
    EXECUTE format('DROP POLICY IF EXISTS club_isolation ON public.%I', t);
    IF has_role THEN
      EXECUTE format(
        'CREATE POLICY club_isolation ON public.%I FOR ALL TO gameclub_app
           USING (%s = (SELECT public.app_club_id()) OR (SELECT public.app_bypass()))
           WITH CHECK (%s = (SELECT public.app_club_id()) OR (SELECT public.app_bypass()))',
        t, CASE WHEN t = 'clubs' THEN 'id' ELSE 'club_id' END, CASE WHEN t = 'clubs' THEN 'id' ELSE 'club_id' END
      );
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO gameclub_app', t);
    END IF;
  END LOOP;
  IF has_role THEN
    GRANT USAGE, SELECT ON SEQUENCE clubs_id_seq TO gameclub_app;
    GRANT EXECUTE ON FUNCTION public.app_club_id() TO gameclub_app;
    GRANT EXECUTE ON FUNCTION public.app_bypass() TO gameclub_app;
  END IF;
END $$;
