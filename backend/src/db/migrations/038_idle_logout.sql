-- 038: автовыход сотрудников при простое — настройка бизнеса.
-- 0 — выключен (по умолчанию: оператор игрового клуба смотрит на таймеры, не касаясь экрана).
-- Владельца не касается: у него свой телефон со своей блокировкой.

ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS idle_logout_min INTEGER NOT NULL DEFAULT 0;
ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_idle_logout_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_idle_logout_check CHECK (idle_logout_min IN (0, 15, 30, 60));
