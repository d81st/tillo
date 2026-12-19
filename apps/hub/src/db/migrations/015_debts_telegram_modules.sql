-- «Долги» и «Telegram-бот для клиентов» становятся модулями по выбору владельца.
-- Раньше долги были всегда, а бот — для всех клубов: чтобы ни у кого ничего не пропало,
-- всем существующим клубам оба модуля включаем. Дальше владелец решает сам.
ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_modules_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_modules_check
  CHECK (modules <@ ARRAY['stations', 'bar', 'shifts', 'expenses', 'bookings', 'debts', 'telegram']::text[]);

UPDATE business_settings
SET modules = ARRAY(SELECT DISTINCT unnest(modules || ARRAY['debts', 'telegram']::text[]) ORDER BY 1)
WHERE NOT ('debts' = ANY(modules) AND 'telegram' = ANY(modules));
