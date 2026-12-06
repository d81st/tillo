# AvtoExpert Pro

Внутренний инструмент офиса автоэкспертизы: мастер из пяти шагов собирает данные о
транспортном средстве и повреждениях, а система формирует экспертное заключение `.docx`
по шаблону. Заключение считается **заполненным** автоматически, когда введены все
обязательные поля; его можно скачать прямо с дашборда.

- **Backend:** Node 22, Express 5, TypeScript (ESM), Drizzle ORM + PostgreSQL, Zod, docxtemplater, sharp
- **Frontend:** React 19, Vite, TanStack Query, Zustand, react-hook-form + Zod, Tailwind 4
- **Прод:** один сервис на Render (Express отдаёт API и фронт), база и файлы в Supabase — см. [docs/DEPLOY.md](docs/DEPLOY.md)

Документация: [docs/INDEX.md](docs/INDEX.md) (архитектура, авторизация, шаблон, деплой).

## Структура

```text
backend/     Express API, Drizzle-миграции (drizzle/), шаблон DOCX (templates/), тесты (tests/)
frontend/    SPA; в проде собирается в backend/public
docs/        документация
scripts/     build.sh (сборка для Render), check-sql-raw.sh (CI)
render.yaml  Blueprint сервиса Render
```

Общего корневого `package.json` нет: `backend` и `frontend` ставятся и запускаются отдельно.
Версия Node зафиксирована в `.nvmrc` и `engines` (22).

## Локальный запуск

1. PostgreSQL. Любой из вариантов:
   - Docker: `cd backend && docker compose up -d postgres` (контейнер `avtoexpert-pro-postgres`, порт 5432);
   - установленный PostgreSQL 16 (Windows: `winget install PostgreSQL.PostgreSQL.16`, затем
     `CREATE DATABASE avtoexpert;`);
   - облако: Supabase (строка Session pooler + `DATABASE_SSL=true`, см. docs/DEPLOY.md).
2. `backend/.env` по образцу `backend/.env.example`:

   ```env
   NODE_ENV=development
   PORT=3000
   DATABASE_URL=postgresql://postgres:postgres@localhost:5432/avtoexpert
   JWT_SECRET=replace-with-at-least-32-characters-secret
   CORS_ORIGIN=http://localhost:5173
   ```

3. Миграции и тестовый пользователь:

   ```bash
   cd backend && npm install
   npm run db:migrate
   npm run db:seed        # логин taev / пароль secret (только для локальной разработки)
   ```

4. Два терминала:

   ```bash
   cd backend && npm run dev     # http://localhost:3000
   cd frontend && npm install && npm run dev   # http://localhost:5173, /api проксируется на :3000
   ```

Проверка: `curl http://localhost:3000/health` → `{"status":"ok", ...}`.

## Проверки

```bash
cd backend  && npm test && npm run lint && npx tsc --noEmit
cd frontend && npm test && npm run lint:ci && npx tsc -b
```

Тесты бэкенда не требуют базы данных. CI (`.github/workflows/platform-mvp.yml`) гоняет
то же плюс `npm audit` и проверку `sql.raw` (`scripts/check-sql-raw.sh`).

## Прод-сборка вручную

```bash
bash scripts/build.sh                     # frontend/dist → backend/public, backend/dist
cd backend && NODE_ENV=production AUTO_MIGRATE=true npm start
```
