-- Несколько бизнесов в одном аккаунте.
-- Человек входит одним логином и паролем, а работает в нескольких бизнесах (разных отраслей или филиалах).
-- В каждом бизнесе у него своя запись сотрудника (роль, права, процент мастера — свои), но вход общий:
-- • основная запись (account_id IS NULL) хранит логин и пароль;
-- • связанные записи в других бизнесах (account_id = id основной) пароля не имеют, логин — копия основного.
-- Изоляция данных не меняется: запрос по-прежнему работает внутри одного бизнеса (RLS по app_club_id).

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS account_id INTEGER REFERENCES users(id),
  -- В какой бизнес вход ведёт по умолчанию — последний открытый
  ADD COLUMN IF NOT EXISTS last_member_id INTEGER REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_account_password;
ALTER TABLE users ADD CONSTRAINT users_account_password CHECK ((account_id IS NULL) = (password_hash IS NOT NULL));

-- Логин уникален среди основных записей; у связанных он совпадает с основным
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_username_key;
DROP INDEX IF EXISTS uniq_username_lower;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_username_lower ON users (lower(username)) WHERE account_id IS NULL;

-- В одном бизнесе у человека одна запись
CREATE UNIQUE INDEX IF NOT EXISTS uniq_account_club ON users (account_id, club_id) WHERE account_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_users_account ON users (account_id) WHERE account_id IS NOT NULL;
