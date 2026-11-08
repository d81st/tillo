# Правила работы в этом репозитории

- Работать прямо в ветке `main`: коммитить и отправлять в `origin main`. Рабочие ветки и pull request не создавать —
  так решил владелец проекта.
- Render выкатывает каждую отправку в `main` на прод сразу. Перед отправкой: проверка типов
  (`backend: npx tsc --noEmit`, `frontend: npx tsc -b`), сборка фронтенда и тесты API
  (`TEST_DATABASE_URL=… npm test` в `backend`).
- Новая миграция (`backend/src/db/migrations/NNN_*.sql`) применяется на проде при старте сервера (`AUTO_MIGRATE=true`).
- Отвечать владельцу по-русски.
