-- 011: бронь «без лимита» (VIP): стол держится с начала брони до закрытия клуба,
-- клиент играет сколько хочет и платит по факту — сессия по такой брони запускается без лимита.
ALTER TABLE bookings ADD COLUMN IF NOT EXISTS unlimited BOOLEAN NOT NULL DEFAULT FALSE;
