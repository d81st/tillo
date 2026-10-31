-- Салон: график работы мастеров, запись клиентом через Telegram и напоминания о записи.
-- • master_schedules — график мастера на неделю: 7 строк, у выходного дня часы пустые.
--   У мастера без графика (нет строк) рабочее время = часы работы салона (как было до графиков).
-- • master_day_offs — исключения на дату: выходной / отпуск / больничный или другие часы.
-- • Настройки салона: принимать запись через бота, за сколько напоминать, на сколько дней вперёд записывать.
-- • Визит помнит, откуда запись (кассир или бот), чат клиента и отправленное напоминание.

CREATE TABLE IF NOT EXISTS master_schedules (
  id          SERIAL PRIMARY KEY,
  club_id     INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  user_id     INTEGER NOT NULL REFERENCES users(id),
  dow         SMALLINT NOT NULL CHECK (dow BETWEEN 1 AND 7), -- 1 — понедельник
  -- Пусто — выходной день недели
  start_time  TIME,
  end_time    TIME,
  CONSTRAINT master_schedules_time CHECK ((start_time IS NULL AND end_time IS NULL) OR (start_time IS NOT NULL AND end_time > start_time)),
  CONSTRAINT master_schedules_day UNIQUE (user_id, dow)
);
CREATE INDEX IF NOT EXISTS idx_master_schedules_club ON master_schedules (club_id, user_id);

CREATE TABLE IF NOT EXISTS master_day_offs (
  id          SERIAL PRIMARY KEY,
  club_id     INTEGER NOT NULL REFERENCES clubs(id) DEFAULT app_club_id(),
  user_id     INTEGER NOT NULL REFERENCES users(id),
  day         DATE NOT NULL,
  -- Пусто — весь день выходной; заполнено — в этот день другие часы
  start_time  TIME,
  end_time    TIME,
  note        TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 80),
  created_by  INTEGER REFERENCES users(id),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT master_day_offs_time CHECK ((start_time IS NULL AND end_time IS NULL) OR (start_time IS NOT NULL AND end_time > start_time)),
  CONSTRAINT master_day_offs_day UNIQUE (user_id, day)
);
CREATE INDEX IF NOT EXISTS idx_master_day_offs_club ON master_day_offs (club_id, day);

ALTER TABLE business_settings
  ADD COLUMN IF NOT EXISTS salon_online_booking BOOLEAN NOT NULL DEFAULT FALSE,
  -- За сколько минут до записи напомнить клиенту в Telegram; 0 — не напоминать
  ADD COLUMN IF NOT EXISTS salon_remind_min INTEGER NOT NULL DEFAULT 120 CHECK (salon_remind_min IN (0, 60, 120, 180, 1440)),
  ADD COLUMN IF NOT EXISTS salon_days_ahead INTEGER NOT NULL DEFAULT 14 CHECK (salon_days_ahead BETWEEN 1 AND 60);

ALTER TABLE visits
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'staff' CHECK (source IN ('staff', 'telegram')),
  -- Чат клиента, записавшегося через бота: туда напоминание и подтверждение
  ADD COLUMN IF NOT EXISTS tg_chat_id BIGINT,
  ADD COLUMN IF NOT EXISTS reminded_at TIMESTAMPTZ,
  -- Клиент нажал «Приду» в напоминании
  ADD COLUMN IF NOT EXISTS client_confirmed_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_visits_remind ON visits (starts_at) WHERE status = 'booked' AND reminded_at IS NULL;

-- Салоны, в которые клиент заходил по ссылке записи (бот общий для всех бизнесов)
ALTER TABLE telegram_links ADD COLUMN IF NOT EXISTS salon_ids INTEGER[] NOT NULL DEFAULT '{}';

DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['master_schedules', 'master_day_offs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gameclub_app') THEN
      IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = t AND policyname = 'club_isolation') THEN
        EXECUTE format(
          'CREATE POLICY club_isolation ON %I FOR ALL TO gameclub_app
             USING (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))
             WITH CHECK (club_id = (SELECT app_club_id()) OR (SELECT app_bypass()))', t);
      END IF;
      EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO gameclub_app', t);
      EXECUTE format('GRANT USAGE, SELECT ON SEQUENCE %I TO gameclub_app', t || '_id_seq');
    END IF;
  END LOOP;
END $$;
