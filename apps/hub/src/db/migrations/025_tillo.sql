-- Новое название продукта — Tillo (было Game Club). Данные не меняются:
-- только название бизнеса по умолчанию для новых записей настроек.
ALTER TABLE business_settings ALTER COLUMN name SET DEFAULT 'Мой бизнес';
