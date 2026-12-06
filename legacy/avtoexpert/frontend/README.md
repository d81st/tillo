# AvtoExpert Frontend

React 19 + TypeScript + Vite. Подробная карта: [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md).

## Структура

```text
src/
  app/            providers, routing (AppRouter, PrivateRoute, AppLayout), ErrorBoundary
  features/
    auth/         вся авторизация одной папкой (api, hooks, model, types, ui) — см. README внутри
    reports/      дашборд, мастер заключения, автосейв, фото
    admin/        админка
  shared/         api-клиент, error-mapping, notifications, loading, lib, context
  components/ui/  UI-примитивы
  schemas/        Zod-схемы шагов мастера
tests/            unit / ui / reports / lint (vitest, jsdom)
```

Все запросы идут на относительный `/api`; в dev Vite проксирует их на `http://localhost:3000`,
в проде фронт отдаётся самим бэкендом. Отдельный `.env` фронту не нужен.

## Команды

```bash
npm install
npm run dev        # http://localhost:5173 (бэкенд должен работать на :3000)
npm run build      # сборка в dist/
npm test           # vitest
npm run lint:ci    # biome без правок
npx tsc -b         # типы
```
