# Деплой: Render + Supabase

Один Web Service на Render: Express отдаёт `/api` и собранный фронтенд из
`backend/public`. База — Supabase Postgres, файлы — Supabase Storage.
Описание сервиса лежит в корневом `render.yaml` (Blueprint).

## 1. Supabase (уже создано)

Проект `avtoexpert` (`sgicqknplcgbygzunolm`, регион `eu-central-1`):

- схема применена (все миграции из `backend/drizzle`), журнал Drizzle заполнен,
  поэтому `AUTO_MIGRATE` при старте ничего не пересоздаёт, а новые миграции применит;
- приватный бакет `avtoexpert` для фото (`photos/*`) и шаблона (`templates/original_example.docx`);
- пользователь-администратор заведён (логин и пароль переданы отдельно).

Что взять из дашборда Supabase:

| Куда | Откуда |
|---|---|
| `DATABASE_URL` | Connect → **Session pooler** (порт 5432): `postgresql://postgres.<ref>:<пароль>@aws-0-eu-central-1.pooler.supabase.com:5432/postgres`. Прямой хост `db.<ref>.supabase.co` работает только по IPv6, Render его не видит. Пароль БД: Project Settings → Database → Reset database password. |
| `SUPABASE_SERVICE_ROLE_KEY` | Project Settings → API keys → `service_role` (секретный; только на сервере). |

## 2. Render

1. New → **Blueprint** → выбрать репозиторий; Render прочитает `render.yaml`.
2. Заполнить переменные с `sync: false`: `DATABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
   `JWT_SECRET` генерируется автоматически, `CORS_ORIGIN` не нужен (берётся адрес сервиса).
3. Deploy. Сборка: `scripts/build.sh` (фронт → `backend/public`, бэк → `backend/dist`),
   старт: `cd backend && npm start`, health-check `/health`.

Переменные окружения сервиса:

| Переменная | Значение |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | строка Session pooler |
| `DATABASE_SSL` | `true` |
| `AUTO_MIGRATE` | `true` — миграции при старте |
| `JWT_SECRET` | ≥ 32 символов |
| `STORAGE_DRIVER` | `supabase` (или `local`: диск Render эфемерный, фото пропадут при деплое) |
| `SUPABASE_URL` | `https://sgicqknplcgbygzunolm.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | ключ `service_role` |
| `SUPABASE_BUCKET` | `avtoexpert` |

На free-плане сервис засыпает без трафика; первое открытие занимает 30–60 с.

## 3. Как это работает

- `backend/src/server.ts`: при `AUTO_MIGRATE=true` вызывает Drizzle-мигратор
  (`backend/drizzle`), затем поднимает сервер; `SIGTERM` завершает запросы и закрывает пул.
- `backend/src/app.ts`: `/api/*` — API; всё остальное — статика из `STATIC_DIR`
  (по умолчанию `backend/public`) с SPA-fallback на `index.html`; хэшированные
  ассеты кэшируются год, `index.html` — `no-cache`.
- `backend/src/shared/services/fileStore.ts`: при `STORAGE_DRIVER=supabase` фото после
  нормализации загружаются в бакет и кэшируются на диске; шаблон читается из бакета
  (при первом запуске туда копируется файл из репозитория). Загрузка шаблона через
  админку обновляет бакет.
- Один домен → cookie `SameSite=Strict` работают, CORS не задействован.

## 4. Локально против Supabase

```bash
cd backend
DATABASE_URL='<Session pooler URL>' DATABASE_SSL=true npm run db:migrate
DATABASE_URL='<Session pooler URL>' DATABASE_SSL=true npm run dev
```

Пересчитать статусы старых заключений разово: `npx tsx scripts/recompute-status.ts`.
