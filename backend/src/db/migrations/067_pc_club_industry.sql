-- 067: отрасль «ПК-клуб». Клуб, где только компьютеры: время на ПК ведёт приложение Tillo на самих компьютерах,
-- на сайте — бар, смены, долги и отчёты. Сфера («Развлечения») в базе не хранится — она выводится из отрасли
-- по каталогу (catalog/directions.ts).
ALTER TABLE business_settings DROP CONSTRAINT IF EXISTS business_settings_industry_check;
ALTER TABLE business_settings ADD CONSTRAINT business_settings_industry_check
  CHECK (industry IN ('game_club', 'pc_club', 'billiard', 'salon', 'shop', 'cafe', 'hotel'));
