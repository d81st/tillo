-- Данные заключения по делу: автомобиль, оценка по MBS-15, повреждения, работы по нормам, запчасти, материалы, УТС.
-- Одним документом (jsonb): их всегда читают и сохраняют вместе, форму проверяет сервер (expertise.details.schema.ts),
-- суммы считает общий код (valuation). Поля, по которым дела ищут и показывают в списке, остаются обычными колонками.

ALTER TABLE expertise_cases ADD COLUMN IF NOT EXISTS details JSONB NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE expertise_cases DROP CONSTRAINT IF EXISTS expertise_cases_details_check;
ALTER TABLE expertise_cases ADD CONSTRAINT expertise_cases_details_check
  CHECK (jsonb_typeof(details) = 'object' AND octet_length(details::text) <= 400000);
