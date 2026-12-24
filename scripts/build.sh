#!/usr/bin/env bash
# Сборка одного сервиса: экраны (apps/desk) собираются и раздаются сервером (apps/hub) из apps/hub/public.
# Используется Render (render.yaml) и подходит для любого сервера.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> Иконки PWA (хранятся в репозитории как base64)"
for f in "$ROOT"/apps/desk/public/*.png.b64; do
  [ -e "$f" ] || continue
  base64 -d "$f" > "${f%.b64}"
done

echo "==> Пакеты (рабочие пространства npm: apps/hub и apps/desk — одна установка в корне)"
cd "$ROOT"
npm ci --include=dev

echo "==> Экраны (apps/desk)"
npm run build --workspace @tillo/desk

echo "==> Сервер (apps/hub, одним файлом: dist/index.js)"
npm run build --workspace @tillo/hub
cd "$ROOT/apps/hub"
rm -rf public
cp -r "$ROOT/apps/desk/dist" public
find public -name "*.b64" -delete

echo "==> Файлы сайта — сжатые копии (br, gzip): сервер отдаёт готовые"
node "$ROOT/scripts/press.mjs" public

# Render хранит папку сборки целиком и разворачивает её при каждом запуске машины. Собранному серверу пакеты не нужны (build-server.mjs это
# проверил в пустой папке), экраны уже скопированы в public. На своей машине ничего не удаляем
if [ "${RENDER:-}" = "true" ]; then
  echo "==> Лишнее для запуска — убрать"
  rm -rf "$ROOT/node_modules" "$ROOT/apps/hub/node_modules" "$ROOT/apps/desk/node_modules" "$ROOT/apps/desk/dist"
fi

echo "==> Готово: apps/hub/dist/index.js + apps/hub/public"
