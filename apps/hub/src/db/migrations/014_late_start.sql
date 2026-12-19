-- Старт с опозданием: кассир не включил время вовремя — запускает «задним числом» на N минут.
-- Время начала считает сервер (сейчас − N), N ограничено настройкой клуба, причина обязательна, всё в журнале.
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS late_minutes INTEGER NOT NULL DEFAULT 0 CHECK (late_minutes BETWEEN 0 AND 180);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS late_reason TEXT NOT NULL DEFAULT '';

-- Сколько минут «задним числом» разрешено клубом; 0 — старт с опозданием выключен
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS late_start_max_min INTEGER NOT NULL DEFAULT 30
  CHECK (late_start_max_min BETWEEN 0 AND 120);
