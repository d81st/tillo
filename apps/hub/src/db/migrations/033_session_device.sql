-- 033: откуда вход. Для администратора системы: устройство и адрес, без пароля и без данных клиентов.
-- Старые сессии остаются без этих полей.

ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS user_agent TEXT;
ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS ip TEXT;
ALTER TABLE refresh_tokens ADD COLUMN IF NOT EXISTS ended_reason TEXT;
