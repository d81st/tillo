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
