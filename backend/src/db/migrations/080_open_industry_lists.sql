-- Отрасль и модули больше не перечислены в базе: единственный список — каталог (catalog/directions.ts), его проверяет сервер
-- при каждом сохранении. Раньше каждая новая отрасль требовала миграции, переписывающей эти два списка в ядре;
-- теперь новая отрасль приносит только свою папку (шаг 8 плана платформы, docs/ADD_INDUSTRY.md).
-- В базе остаётся только проверка формы значения: латиница, цифры, подчёркивание.

ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_industry_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_industry_check
  CHECK (industry ~ '^[a-z][a-z0-9_]{1,31}$');

ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_modules_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_modules_check
  CHECK (array_to_string(modules, ',') ~ '^([a-z][a-z0-9]{1,31})?(,[a-z][a-z0-9]{1,31})*$');

-- Так же — «источник» оплаты и долга и «назначение» онлайн-платежа: список хранил названия отраслей (tuition, stay …),
-- и каждая новая отрасль, принимающая деньги, снова переписывала его в ядре. Остаётся проверка формы значения.
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_source_check;
ALTER TABLE payments ADD CONSTRAINT payments_source_check CHECK (source ~ '^[a-z][a-z0-9_]{1,31}$');

ALTER TABLE debts DROP CONSTRAINT IF EXISTS debts_source_check;
ALTER TABLE debts ADD CONSTRAINT debts_source_check CHECK (source ~ '^[a-z][a-z0-9_]{1,31}$');

ALTER TABLE online_payments DROP CONSTRAINT IF EXISTS online_payments_purpose_check;
ALTER TABLE online_payments ADD CONSTRAINT online_payments_purpose_check CHECK (purpose ~ '^[a-z][a-z0-9_]{1,31}$');
