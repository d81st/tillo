-- 008: модули клуба.
-- Всегда включены: клиенты и долги, сотрудники, настройки, аудит, отчёты.
-- По выбору владельца: stations (точки и сессии), bar (бар и склад), shifts (смены и касса), expenses (расходы).
-- Выключенный модуль пропадает из меню и не выполняется сервером; его данные сохраняются.

ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS modules TEXT[] NOT NULL DEFAULT '{}';
ALTER TABLE business_settings ADD COLUMN IF NOT EXISTS onboarding_done BOOLEAN NOT NULL DEFAULT FALSE;

-- Клубы, которые уже работают, сохраняют всё как было и не видят окна первого входа
UPDATE business_settings
SET modules = ARRAY['stations', 'bar', 'shifts', 'expenses'], onboarding_done = TRUE
WHERE NOT onboarding_done;

ALTER TABLE business_settings ADD CONSTRAINT business_settings_modules_check
  CHECK (modules <@ ARRAY['stations', 'bar', 'shifts', 'expenses']::text[]);
