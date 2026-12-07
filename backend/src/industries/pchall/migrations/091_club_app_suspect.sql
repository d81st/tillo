-- 091: лицензия кассы ПК-зала. Касса при каждом обновлении лицензии называет компьютер, на котором работает. Если ключ приложения
-- вдруг пришёл с другого компьютера (кассу скопировали или переустановили), сайт запоминает это: владелец видит предупреждение
-- и одной кнопкой «Отключить приложение» закрывает старый ключ.
ALTER TABLE club_apps ADD COLUMN IF NOT EXISTS suspect_machine TEXT NOT NULL DEFAULT '' CHECK (char_length(suspect_machine) <= 100);
ALTER TABLE club_apps ADD COLUMN IF NOT EXISTS suspect_at TIMESTAMPTZ;
