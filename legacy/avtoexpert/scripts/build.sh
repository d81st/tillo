#!/usr/bin/env bash
# Сборка одного сервиса: фронт собирается в frontend/dist и копируется в backend/public,
# откуда его раздаёт Express. Используется Render (render.yaml) и любым другим сервером.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> Frontend"
cd "$ROOT/frontend"
npm ci --include=dev
npm run build

echo "==> Backend"
cd "$ROOT/backend"
npm ci --include=dev
npm run build
rm -rf public
cp -r "$ROOT/frontend/dist" public

echo "==> Done: backend/dist + backend/public"
