-- Полная установка Game Club: все миграции + начальные данные.
-- Выполнить один раз в Supabase → SQL Editor (или просто `npm run db:migrate`).
-- Файл сгенерирован командой `npm run db:bundle` — не редактируйте вручную.

CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now());

-- ==================== 001_base.sql ====================
DO $bundle$ BEGIN IF NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '001_base.sql') THEN
EXECUTE $mig$
-- 001: базовая схема (исходная версия приложения). Идемпотентна.

CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  username      TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name     TEXT NOT NULL DEFAULT '',
  role          TEXT NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'operator')),
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS stations (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  type          TEXT NOT NULL CHECK (type IN ('ps', 'billiard')),
  hourly_rate   INTEGER NOT NULL CHECK (hourly_rate >= 0), -- сум/час (стандарт, 1-2 чел)
  group_enabled BOOLEAN NOT NULL DEFAULT FALSE,            -- групповой тариф включён (напр. PS3)
  group_rate    INTEGER,                                   -- сум/час при 3+ человек
  is_active     BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS shifts (
  id                SERIAL PRIMARY KEY,
  closed_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_by         INTEGER NOT NULL REFERENCES users(id),
  sessions_count    INTEGER NOT NULL,
  total_minutes     INTEGER NOT NULL,
  cash_expected     BIGINT NOT NULL,   -- наличные по программе
  card_expected     BIGINT NOT NULL,
  transfer_expected BIGINT NOT NULL,
  cash_actual       BIGINT,            -- наличные по факту (пересчёт кассы)
  discrepancy       BIGINT,            -- факт минус программа (минус = недостача)
  note              TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS sessions (
  id             SERIAL PRIMARY KEY,
  station_id     INTEGER NOT NULL REFERENCES stations(id),
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'closed', 'cancelled')),
  started_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at       TIMESTAMPTZ,
  hourly_rate    INTEGER NOT NULL,          -- снимок тарифа на момент старта
  minutes        INTEGER,                   -- итоговые минуты (заполняется при закрытии)
  amount         INTEGER,                   -- рассчитанная сумма, сум
  amount_final   INTEGER,                   -- фактически взятая сумма (может отличаться)
  payment_method TEXT CHECK (payment_method IN ('cash', 'card', 'transfer')),
  note           TEXT NOT NULL DEFAULT '',
  players_count  INTEGER,                                  -- сколько человек (для группового тарифа)
  rate_kind      TEXT NOT NULL DEFAULT 'standard' CHECK (rate_kind IN ('standard','group')),
  opened_by      INTEGER NOT NULL REFERENCES users(id),
  closed_by      INTEGER REFERENCES users(id),
  shift_id       INTEGER REFERENCES shifts(id), -- заполняется при сдаче смены
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_sessions_shift ON sessions (shift_id);

-- На одной точке может быть только одна активная сессия
CREATE UNIQUE INDEX IF NOT EXISTS uniq_active_session_per_station
  ON sessions (station_id) WHERE status = 'active';

CREATE INDEX IF NOT EXISTS idx_sessions_started_at ON sessions (started_at);
CREATE INDEX IF NOT EXISTS idx_sessions_status ON sessions (status);

-- Бар: каталог товаров и продажи
CREATE TABLE IF NOT EXISTS products (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  price      INTEGER NOT NULL CHECK (price >= 0),
  category   TEXT NOT NULL DEFAULT 'drink' CHECK (category IN ('drink','snack','other')),
  is_active  BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS sales (
  id             SERIAL PRIMARY KEY,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by     INTEGER NOT NULL REFERENCES users(id),
  session_id     INTEGER REFERENCES sessions(id), -- если привязано к точке, оплата при закрытии сессии
  payment_method TEXT CHECK (payment_method IN ('cash','card','transfer')),
  total          BIGINT NOT NULL,
  note           TEXT NOT NULL DEFAULT '',
  shift_id       INTEGER REFERENCES shifts(id),
  deleted_at     TIMESTAMPTZ,
  deleted_by     INTEGER REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS sale_items (
  id           SERIAL PRIMARY KEY,
  sale_id      INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id   INTEGER REFERENCES products(id),
  product_name TEXT NOT NULL,   -- снимок названия на момент продажи
  unit_price   INTEGER NOT NULL, -- снимок цены
  qty          INTEGER NOT NULL CHECK (qty > 0),
  amount       BIGINT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sales_created_at ON sales (created_at);
CREATE INDEX IF NOT EXISTS idx_sales_session ON sales (session_id);
CREATE INDEX IF NOT EXISTS idx_sales_shift ON sales (shift_id);
CREATE INDEX IF NOT EXISTS idx_sale_items_sale ON sale_items (sale_id);

$mig$;
INSERT INTO _migrations (name) VALUES ('001_base.sql');
END IF; END $bundle$;

-- ==================== 002_compat.sql ====================
DO $bundle$ BEGIN IF NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '002_compat.sql') THEN
EXECUTE $mig$
-- 002: выравнивание старых баз.
-- Базы, созданные из ранних версий (setup_supabase.sql), могли не получить колонки,
-- добавленные позже в schema.sql: CREATE TABLE IF NOT EXISTS их не добавляет.

ALTER TABLE users    ADD COLUMN IF NOT EXISTS is_active     BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE stations ADD COLUMN IF NOT EXISTS group_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE stations ADD COLUMN IF NOT EXISTS group_rate    INTEGER;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS players_count INTEGER;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS rate_kind     TEXT NOT NULL DEFAULT 'standard';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS shift_id      INTEGER REFERENCES shifts(id);
CREATE INDEX IF NOT EXISTS idx_sessions_shift ON sessions (shift_id);

$mig$;
INSERT INTO _migrations (name) VALUES ('002_compat.sql');
END IF; END $bundle$;

-- ==================== 003_club_v2.sql ====================
DO $bundle$ BEGIN IF NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '003_club_v2.sql') THEN
EXECUTE $mig$
-- 003: полноценное приложение клуба (фазы 2–7 ТЗ).
-- Только добавляющие изменения: новые таблицы, новые колонки с DEFAULT,
-- расширение CHECK-ограничений (старые значения остаются допустимыми).

-- ============ Настройки бизнеса (одна строка) ============
CREATE TABLE IF NOT EXISTS business_settings (
  id                   INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  name                 TEXT NOT NULL DEFAULT 'Game Club',
  phone                TEXT NOT NULL DEFAULT '',
  address              TEXT NOT NULL DEFAULT '',
  open_time            TIME NOT NULL DEFAULT '10:00',
  close_time           TIME NOT NULL DEFAULT '02:00',
  allow_negative_stock BOOLEAN NOT NULL DEFAULT FALSE,
  telegram_chat_id     TEXT NOT NULL DEFAULT '',
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO business_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

-- ============ Пользователи: роли, права, Telegram, защита входа ============
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('owner', 'admin', 'operator'));
ALTER TABLE users ADD COLUMN IF NOT EXISTS telegram_id        BIGINT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS permissions        JSONB NOT NULL DEFAULT '{}'::jsonb; -- поправки поверх роли
ALTER TABLE users ADD COLUMN IF NOT EXISTS discount_limit_pct INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS writeoff_limit     BIGINT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_seen_at       TIMESTAMPTZ;
ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_logins      INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until       TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_users_telegram ON users (telegram_id) WHERE telegram_id IS NOT NULL;

-- Первый активный админ становится владельцем (у владельца все права и их нельзя снять)
UPDATE users SET role = 'owner'
WHERE id = (SELECT id FROM users WHERE role = 'admin' AND is_active ORDER BY id LIMIT 1)
  AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'owner');
-- Администраторы по-прежнему могут корректировать суммы: даём им лимит скидки 100%
UPDATE users SET discount_limit_pct = 100, writeoff_limit = 100000000 WHERE role = 'admin';

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  token_hash  TEXT NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  revoked_at  TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_refresh_user ON refresh_tokens (user_id);

-- ============ Точки: типы и иконки ============
ALTER TABLE stations DROP CONSTRAINT IF EXISTS stations_type_check;
ALTER TABLE stations ADD CONSTRAINT stations_type_check CHECK (type IN ('ps', 'billiard', 'vr', 'other'));
ALTER TABLE stations ALTER COLUMN type SET DEFAULT 'ps';
ALTER TABLE stations ADD COLUMN IF NOT EXISTS icon TEXT NOT NULL DEFAULT '';

-- ============ Тарифные планы и пакеты ============
CREATE TABLE IF NOT EXISTS rate_plans (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL,
  station_type TEXT,                         -- NULL = для всех типов
  station_id   INTEGER REFERENCES stations(id), -- NULL = для всех точек типа
  starts_at    TIME NOT NULL,                -- окно действия; через полночь — starts_at > ends_at
  ends_at      TIME NOT NULL,
  days_mask    INTEGER NOT NULL DEFAULT 127, -- бит 0 = пн … бит 6 = вс
  hourly_rate  INTEGER NOT NULL CHECK (hourly_rate >= 0),
  priority     INTEGER NOT NULL DEFAULT 0,
  is_active    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS packages (
  id             SERIAL PRIMARY KEY,
  name           TEXT NOT NULL,
  station_type   TEXT,                        -- NULL = для всех типов
  kind           TEXT NOT NULL DEFAULT 'duration' CHECK (kind IN ('duration', 'until')),
  minutes        INTEGER,                     -- для kind = duration
  until_time     TIME,                        -- для kind = until («ночь до 08:00»)
  price          INTEGER NOT NULL CHECK (price >= 0),
  available_from TIME,                        -- когда пакет можно продать (NULL = всегда)
  available_to   TIME,
  is_active      BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order     INTEGER NOT NULL DEFAULT 0,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ============ Клиенты ============
CREATE TABLE IF NOT EXISTS customers (
  id                   SERIAL PRIMARY KEY,
  name                 TEXT NOT NULL,
  phone                TEXT NOT NULL DEFAULT '',
  note                 TEXT NOT NULL DEFAULT '',
  default_discount_pct INTEGER NOT NULL DEFAULT 0 CHECK (default_discount_pct BETWEEN 0 AND 100),
  is_active            BOOLEAN NOT NULL DEFAULT TRUE,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_customers_phone ON customers (phone);
CREATE INDEX IF NOT EXISTS idx_customers_name ON customers (LOWER(name));

-- ============ Смены: открытие работником, подтверждение админом ============
ALTER TABLE shifts ALTER COLUMN closed_at DROP NOT NULL;
ALTER TABLE shifts ALTER COLUMN closed_at DROP DEFAULT;
ALTER TABLE shifts ALTER COLUMN closed_by DROP NOT NULL;
ALTER TABLE shifts ALTER COLUMN sessions_count SET DEFAULT 0;
ALTER TABLE shifts ALTER COLUMN total_minutes SET DEFAULT 0;
ALTER TABLE shifts ALTER COLUMN cash_expected SET DEFAULT 0;
ALTER TABLE shifts ALTER COLUMN card_expected SET DEFAULT 0;
ALTER TABLE shifts ALTER COLUMN transfer_expected SET DEFAULT 0;
ALTER TABLE shifts ADD COLUMN IF NOT EXISTS status       TEXT NOT NULL DEFAULT 'closed';
ALTER TABLE shifts ADD COLUMN IF NOT EXISTS opened_at    TIMESTAMPTZ;
ALTER TABLE shifts ADD COLUMN IF NOT EXISTS opened_by    INTEGER REFERENCES users(id);
ALTER TABLE shifts ADD COLUMN IF NOT EXISTS cash_start   BIGINT NOT NULL DEFAULT 0;
ALTER TABLE shifts ADD COLUMN IF NOT EXISTS revenue      BIGINT;
ALTER TABLE shifts ADD COLUMN IF NOT EXISTS expenses_total BIGINT;
ALTER TABLE shifts ADD COLUMN IF NOT EXISTS confirmed_at TIMESTAMPTZ;
ALTER TABLE shifts ADD COLUMN IF NOT EXISTS confirmed_by INTEGER REFERENCES users(id);
ALTER TABLE shifts ADD COLUMN IF NOT EXISTS unclosed_notified_on DATE;
ALTER TABLE shifts DROP CONSTRAINT IF EXISTS shifts_status_check;
ALTER TABLE shifts ADD CONSTRAINT shifts_status_check CHECK (status IN ('open', 'closed', 'confirmed'));
-- В клубе одновременно может быть открыта только одна смена
CREATE UNIQUE INDEX IF NOT EXISTS uniq_open_shift ON shifts ((TRUE)) WHERE status = 'open';

-- ============ Сессии: лимиты, пауза, скидки, клиент ============
ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_payment_method_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_payment_method_check
  CHECK (payment_method IN ('cash', 'card', 'transfer', 'debt', 'mixed'));
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS mode            TEXT NOT NULL DEFAULT 'unlimited';
ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_mode_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_mode_check CHECK (mode IN ('unlimited', 'time', 'amount', 'package'));
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS planned_minutes INTEGER;          -- лимит (с учётом продлений)
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS fixed_amount    INTEGER;          -- цена купленного лимита/пакета
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS package_id      INTEGER REFERENCES packages(id);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS rate_plan_id    INTEGER REFERENCES rate_plans(id);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS paused_at       TIMESTAMPTZ;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS paused_seconds  INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS customer_id     INTEGER REFERENCES customers(id);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS customer_name   TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS discount_amount BIGINT NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS discount_reason TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS bar_amount      BIGINT;           -- снимок бара на момент закрытия
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS total_due       BIGINT;           -- время + бар − скидка
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS debt_amount     BIGINT NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS time_up_notified_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_sessions_ended_at ON sessions (ended_at);
CREATE INDEX IF NOT EXISTS idx_sessions_customer ON sessions (customer_id);

-- ============ Бар: склад, себестоимость, свободные категории ============
ALTER TABLE products DROP CONSTRAINT IF EXISTS products_category_check;
ALTER TABLE products ADD COLUMN IF NOT EXISTS cost_price          INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS stock_qty           INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS low_stock_threshold INTEGER NOT NULL DEFAULT 0;
ALTER TABLE products ADD COLUMN IF NOT EXISTS unit                TEXT NOT NULL DEFAULT 'pcs';
-- Старые товары остатки не вели: чтобы продажи не встали, учёт остатка у них выключен
ALTER TABLE products ADD COLUMN IF NOT EXISTS track_stock         BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE products ADD COLUMN IF NOT EXISTS barcode             TEXT NOT NULL DEFAULT '';
ALTER TABLE products ADD COLUMN IF NOT EXISTS is_pinned           BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE sales DROP CONSTRAINT IF EXISTS sales_payment_method_check;
ALTER TABLE sales ADD CONSTRAINT sales_payment_method_check
  CHECK (payment_method IN ('cash', 'card', 'transfer', 'debt', 'mixed'));
ALTER TABLE sales ADD COLUMN IF NOT EXISTS customer_id INTEGER REFERENCES customers(id);
ALTER TABLE sale_items ADD COLUMN IF NOT EXISTS unit_cost INTEGER NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS stock_moves (
  id         SERIAL PRIMARY KEY,
  product_id INTEGER NOT NULL REFERENCES products(id),
  qty_delta  INTEGER NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('in', 'sale', 'sale_cancel', 'writeoff', 'inventory')),
  sale_id    INTEGER REFERENCES sales(id),
  unit_cost  INTEGER,
  comment    TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_stock_moves_product ON stock_moves (product_id, created_at);

-- ============ Долги ============
CREATE TABLE IF NOT EXISTS debts (
  id                 SERIAL PRIMARY KEY,
  customer_id        INTEGER NOT NULL REFERENCES customers(id),
  amount             BIGINT NOT NULL CHECK (amount > 0),
  reason             TEXT NOT NULL DEFAULT '',
  due_date           DATE,
  source             TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual', 'session', 'sale')),
  session_id         INTEGER REFERENCES sessions(id),
  sale_id            INTEGER REFERENCES sales(id),
  shift_id           INTEGER REFERENCES shifts(id),
  created_by         INTEGER NOT NULL REFERENCES users(id),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  written_off        BIGINT NOT NULL DEFAULT 0,
  written_off_reason TEXT NOT NULL DEFAULT '',
  written_off_by     INTEGER REFERENCES users(id),
  written_off_at     TIMESTAMPTZ,
  voided_at          TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_debts_customer ON debts (customer_id);
CREATE INDEX IF NOT EXISTS idx_debts_created ON debts (created_at);

-- ============ Журнал платежей: единый источник для касс по каналам ============
-- Каждое поступление денег (или возврат) — строка с методом cash/card.
-- Отчёты «Наличные» и «Карта» считаются только отсюда, поэтому сходятся везде.
CREATE TABLE IF NOT EXISTS payments (
  id         SERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by INTEGER REFERENCES users(id),
  shift_id   INTEGER REFERENCES shifts(id),
  method     TEXT NOT NULL CHECK (method IN ('cash', 'card', 'transfer')),
  amount     BIGINT NOT NULL,                  -- минус = возврат клиенту
  source     TEXT NOT NULL CHECK (source IN ('session', 'sale', 'debt')),
  kind       TEXT NOT NULL DEFAULT 'payment' CHECK (kind IN ('payment', 'prepaid', 'refund')),
  session_id INTEGER REFERENCES sessions(id),
  sale_id    INTEGER REFERENCES sales(id),
  debt_id    INTEGER REFERENCES debts(id),
  note       TEXT NOT NULL DEFAULT '',
  voided_at  TIMESTAMPTZ,
  legacy     BOOLEAN NOT NULL DEFAULT FALSE
);
CREATE INDEX IF NOT EXISTS idx_payments_created ON payments (created_at);
CREATE INDEX IF NOT EXISTS idx_payments_session ON payments (session_id);
CREATE INDEX IF NOT EXISTS idx_payments_sale ON payments (sale_id);
CREATE INDEX IF NOT EXISTS idx_payments_debt ON payments (debt_id);
CREATE INDEX IF NOT EXISTS idx_payments_shift ON payments (shift_id);

-- ============ Расходы и инкассация ============
CREATE TABLE IF NOT EXISTS expenses (
  id             SERIAL PRIMARY KEY,
  amount         BIGINT NOT NULL CHECK (amount > 0),
  category       TEXT NOT NULL DEFAULT 'other'
                 CHECK (category IN ('purchase', 'salary', 'rent', 'utilities', 'other')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'card')),
  comment        TEXT NOT NULL DEFAULT '',
  shift_id       INTEGER REFERENCES shifts(id),
  created_by     INTEGER NOT NULL REFERENCES users(id),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at     TIMESTAMPTZ,
  deleted_by     INTEGER REFERENCES users(id)
);
CREATE INDEX IF NOT EXISTS idx_expenses_created ON expenses (created_at);
CREATE INDEX IF NOT EXISTS idx_expenses_shift ON expenses (shift_id);

CREATE TABLE IF NOT EXISTS cash_movements (
  id         SERIAL PRIMARY KEY,
  shift_id   INTEGER NOT NULL REFERENCES shifts(id),
  kind       TEXT NOT NULL CHECK (kind IN ('withdrawal', 'deposit')),
  amount     BIGINT NOT NULL CHECK (amount > 0),
  comment    TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_cash_movements_shift ON cash_movements (shift_id);

-- ============ Аудит ============
CREATE TABLE IF NOT EXISTS audit_log (
  id         SERIAL PRIMARY KEY,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_id    INTEGER REFERENCES users(id),
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  INTEGER,
  old_value  JSONB,
  new_value  JSONB,
  note       TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log (created_at);
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_log (entity, entity_id);

-- ============ Перенос старых данных в журнал платежей ============
-- Закрытые сессии: оплата за время
INSERT INTO payments (created_at, created_by, shift_id, method, amount, source, session_id, legacy)
SELECT se.ended_at, se.closed_by, se.shift_id, se.payment_method, se.amount_final, 'session', se.id, TRUE
FROM sessions se
WHERE se.status = 'closed'
  AND se.payment_method IN ('cash', 'card', 'transfer')
  AND COALESCE(se.amount_final, 0) <> 0;

-- Продажи бара: на столе — как часть оплаты сессии, отдельные — как продажа
INSERT INTO payments (created_at, created_by, shift_id, method, amount, source, session_id, sale_id, legacy)
SELECT COALESCE(se.ended_at, s.created_at), s.created_by, s.shift_id, s.payment_method, s.total,
       CASE WHEN s.session_id IS NULL THEN 'sale' ELSE 'session' END, s.session_id, s.id, TRUE
FROM sales s
LEFT JOIN sessions se ON se.id = s.session_id
WHERE s.deleted_at IS NULL
  AND s.payment_method IN ('cash', 'card', 'transfer')
  AND s.total <> 0;

-- Снимок бара и итога у старых закрытых сессий (без JOIN с позициями — только sales.total)
UPDATE sessions se
SET bar_amount = b.bar,
    total_due  = COALESCE(se.amount_final, 0) + b.bar
FROM (
  SELECT s2.id, COALESCE((SELECT SUM(total) FROM sales WHERE session_id = s2.id AND deleted_at IS NULL), 0) AS bar
  FROM sessions s2
  WHERE s2.status = 'closed' AND s2.bar_amount IS NULL
) b
WHERE se.id = b.id;

$mig$;
INSERT INTO _migrations (name) VALUES ('003_club_v2.sql');
END IF; END $bundle$;

-- ==================== 004_app_role_access.sql ====================
DO $bundle$ BEGIN IF NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '004_app_role_access.sql') THEN
EXECUTE $mig$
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

$mig$;
INSERT INTO _migrations (name) VALUES ('004_app_role_access.sql');
END IF; END $bundle$;

-- ==================== 005_zones.sql ====================
DO $bundle$ BEGIN IF NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '005_zones.sql') THEN
EXECUTE $mig$
-- 005: точки без типов. Вместо фиксированного типа (ps / billiard / …) — необязательная зона,
-- которую владелец пишет сам («VIP», «Зал 1», «Бильярд»), и значок по выбору.
-- Колонки type / station_type остаются в базе для истории, но приложение их больше не использует.

ALTER TABLE stations ADD COLUMN IF NOT EXISTS zone TEXT NOT NULL DEFAULT '';
ALTER TABLE stations DROP CONSTRAINT IF EXISTS stations_type_check;
ALTER TABLE stations ALTER COLUMN type DROP NOT NULL;
ALTER TABLE stations ALTER COLUMN type DROP DEFAULT;

-- Существующие точки: тип превращается в зону, значок сохраняется таким же, как был
UPDATE stations
SET zone = CASE type WHEN 'ps' THEN 'PlayStation' WHEN 'billiard' THEN 'Бильярд' WHEN 'vr' THEN 'VR' ELSE '' END
WHERE zone = '' AND type IS NOT NULL;
UPDATE stations
SET icon = CASE type WHEN 'ps' THEN 'gamepad' WHEN 'billiard' THEN 'billiard' WHEN 'vr' THEN 'vr' ELSE 'station' END
WHERE icon = '' AND type IS NOT NULL;

-- Тарифные планы и пакеты: «для типа» → «для зоны» (NULL = для всех точек)
ALTER TABLE rate_plans ADD COLUMN IF NOT EXISTS zone TEXT;
UPDATE rate_plans
SET zone = CASE station_type WHEN 'ps' THEN 'PlayStation' WHEN 'billiard' THEN 'Бильярд' WHEN 'vr' THEN 'VR' ELSE NULL END
WHERE zone IS NULL AND station_type IS NOT NULL;

ALTER TABLE packages ADD COLUMN IF NOT EXISTS zone TEXT;
UPDATE packages
SET zone = CASE station_type WHEN 'ps' THEN 'PlayStation' WHEN 'billiard' THEN 'Бильярд' WHEN 'vr' THEN 'VR' ELSE NULL END
WHERE zone IS NULL AND station_type IS NOT NULL;

$mig$;
INSERT INTO _migrations (name) VALUES ('005_zones.sql');
END IF; END $bundle$;

-- ==================== 006_clubs.sql ====================
DO $bundle$ BEGIN IF NOT EXISTS (SELECT 1 FROM _migrations WHERE name = '006_clubs.sql') THEN
EXECUTE $mig$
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

$mig$;
INSERT INTO _migrations (name) VALUES ('006_clubs.sql');
END IF; END $bundle$;

-- Владелец по умолчанию: admin / admin123 — сразу смените пароль
INSERT INTO users (username, password_hash, full_name, role, discount_limit_pct)
VALUES ('admin', '$2a$10$a3yJUSwJGY0D3k6AVs.Gv.TNWoq.NJgRNqE3C5hvF6lv/SwfXYK/.', 'Владелец', 'owner', 100)
ON CONFLICT (username) DO NOTHING;

INSERT INTO stations (name, type, hourly_rate, sort_order)
SELECT * FROM (VALUES
  ('PS 1', 'ps', 15000, 1),
  ('PS 2', 'ps', 15000, 2),
  ('PS 3', 'ps', 15000, 3),
  ('PS 4', 'ps', 15000, 4),
  ('Бильярд 1', 'billiard', 40000, 5),
  ('Бильярд 2', 'billiard', 40000, 6)
) AS v(name, type, hourly_rate, sort_order)
WHERE NOT EXISTS (SELECT 1 FROM stations);
