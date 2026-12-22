-- 096: инкассация в сданной смене кассы ПК-зала. Наличные, которые забрали из кассы посреди смены: выручка от них
-- не меняется, а «должно быть в кассе» меньше — без этого поля начало + приход не сходились бы с cash_expected.
ALTER TABLE pc_shifts ADD COLUMN IF NOT EXISTS collected BIGINT NOT NULL DEFAULT 0;
