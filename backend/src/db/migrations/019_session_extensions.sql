-- Продления сессии учитываются отдельно: ошибочное «+30 минут» можно убрать,
-- но только добавленное продлением, а не купленное при старте время.
ALTER TABLE sessions
  ADD COLUMN IF NOT EXISTS extended_minutes INTEGER NOT NULL DEFAULT 0 CHECK (extended_minutes >= 0),
  ADD COLUMN IF NOT EXISTS extended_amount INTEGER NOT NULL DEFAULT 0 CHECK (extended_amount >= 0),
  -- Досрочное завершение: время по факту по тарифу (не дороже купленного), разница — клиенту
  ADD COLUMN IF NOT EXISTS early_finish BOOLEAN NOT NULL DEFAULT false;
