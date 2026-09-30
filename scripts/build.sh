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

echo "==> Фронтенд"
cd "$ROOT/frontend"
npm ci --include=dev
npm run build

echo "==> Бэкенд"
cd "$ROOT/backend"
npm ci --include=dev
npm run build
rm -rf public
cp -r "$ROOT/frontend/dist" public
find public -name "*.b64" -delete

echo "==> Готово: backend/dist + backend/public"
