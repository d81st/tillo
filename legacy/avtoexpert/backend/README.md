# AvtoExpert Backend

Express 5 + TypeScript (ESM) + Drizzle ORM + PostgreSQL. Подробная карта:
[`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md).

## Структура

```text
src/
  app.ts, server.ts   composition root и старт (миграции при AUTO_MIGRATE, статика фронта)
  config/env.ts       переменные окружения (Zod)
  db/                 schema, пул, seed
  common/             errors, middleware (errorHandler, validate, upload)
  shared/             logger, storage
  modules/
    auth/             логин, токены, lockout, middleware auth/csrf — см. README внутри
    experts/          эксперты
    reports/          заключения, полнота, генерация DOCX, фото
    admin/            админка, загрузка шаблона
drizzle/              SQL-миграции (drizzle-kit)
templates/            активный шаблон DOCX — см. README внутри
tests/                unit / property / smoke / fixtures (vitest)
```

Основные маршруты: `POST /api/login|logout|refresh`, `GET /api/me`,
`/api/experts`, `/api/reports` (+ `/:id/step-N`, `/:id/autosave`, `/:id/download`,
`/:id/photos`), `/api/admin/*`, `GET /health`.

## Переменные окружения

См. `.env.example`. Обязательные: `DATABASE_URL`, `JWT_SECRET` (≥ 32 символов);
в production также `CORS_ORIGIN` (на Render подставляется `RENDER_EXTERNAL_URL`).
Опциональные: `PORT`, `DATABASE_SSL`, `AUTO_MIGRATE`, `UPLOAD_DIR`, `TEMPLATE_DIR`,
`STATIC_DIR`, `STORAGE_DRIVER`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.

## Команды

```bash
npm install
npm run dev            # tsx watch
npm run build && npm start
npm test               # vitest (без БД)
npm run lint           # biome
npx tsc --noEmit
npm run db:generate    # новая миграция из schema.ts
npm run db:migrate     # применить миграции
npm run db:seed        # тестовый пользователь taev/secret (только локально)
```

Локальный PostgreSQL: `docker compose up -d postgres` (или установленный сервер,
см. корневой README).
