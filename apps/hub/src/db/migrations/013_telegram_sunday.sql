-- Недельное напоминание клиентам по умолчанию — в воскресенье (в 10:00, как и раньше)
ALTER TABLE telegram_links ALTER COLUMN weekly_dow SET DEFAULT 7;
