-- 065: фискальный чек при погашении долга.
-- Долговая часть расчёта в чек продажи не входит — деньги за неё приходят позже. Чек на них пробивается
-- при погашении: один чек на одно погашение, даже если оно закрыло несколько долгов клиента.
-- payment_ids — платежи погашения в этом чеке: по ним отмена платежа находит чек (не отправлен — уменьшает
-- или снимает его, отправлен — пробивает возврат).
ALTER TABLE fiscal_receipts ADD COLUMN IF NOT EXISTS payment_ids INTEGER[] NOT NULL DEFAULT '{}';
CREATE INDEX IF NOT EXISTS idx_fiscal_receipts_payments ON fiscal_receipts USING gin (payment_ids) WHERE source = 'debt';
