-- 056: программа лояльности — баллы клиента (1 балл = 1 сум).
-- • foundation_config: earn_pct — сколько процентов от оплаченных денег начисляется баллами,
--   max_redeem_pct — какую часть счёта можно оплатить баллами.
-- • Списание баллов — скидка в счёте (выручка уменьшается, касса сходится); начисление — обещание клиенту,
--   не деньги. loyalty_entries — история: начислено / списано / поправка, к какому чеку.

ALTER TABLE foundation_config
  ADD COLUMN IF NOT EXISTS earn_pct NUMERIC(4, 1) NOT NULL DEFAULT 0 CHECK (earn_pct BETWEEN 0 AND 30),
  ADD COLUMN IF NOT EXISTS max_redeem_pct INTEGER NOT NULL DEFAULT 50 CHECK (max_redeem_pct BETWEEN 0 AND 100);

ALTER TABLE loyalty_entries
  ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'adjust' CHECK (kind IN ('earn', 'redeem', 'adjust')),
  ADD COLUMN IF NOT EXISTS session_id INTEGER REFERENCES sessions(id),
  ADD COLUMN IF NOT EXISTS sale_id INTEGER REFERENCES sales(id),
  ADD COLUMN IF NOT EXISTS visit_id INTEGER REFERENCES visits(id),
  ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES users(id);

ALTER TABLE loyalty_accounts DROP CONSTRAINT IF EXISTS loyalty_accounts_points_nonneg;
ALTER TABLE loyalty_accounts ADD CONSTRAINT loyalty_accounts_points_nonneg CHECK (points >= 0);
