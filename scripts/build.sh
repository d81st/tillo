#!/usr/bin/env bash
# Сборка одного сервиса: фронт собирается и раздаётся бэкендом из backend/public.
# Используется Render (render.yaml) и подходит для любого сервера.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> Иконки PWA (хранятся в репозитории как base64)"
for f in "$ROOT"/frontend/public/*.png.b64; do
  [ -e "$f" ] || continue
  base64 -d "$f" > "${f%.b64}"
done

echo "==> Пакеты (рабочие пространства npm: backend и frontend — одна установка в корне)"
cd "$ROOT"
npm ci --include=dev

echo "==> Фронтенд"
npm run build --workspace frontend

echo "==> Бэкенд (сервер одним файлом: backend/dist/server.mjs)"
npm run build --workspace backend
cd "$ROOT/backend"
rm -rf public
cp -r "$ROOT/frontend/dist" public
find public -name "*.b64" -delete

echo "==> Готово: backend/dist/server.mjs + backend/public"
