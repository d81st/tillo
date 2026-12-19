#!/usr/bin/env bash
# Запуск сайта на Render (и на любом сервере). В настройках сервиса Render: Start Command — `bash scripts/start.sh`,
# Build Command — `bash scripts/build.sh`. Команды живут здесь, в репозитории: переезд папок не требует правок в Render.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT/apps/hub"
# exec — сигналы остановки (выкатка новой версии) приходят прямо серверу, он закрывается аккуратно
exec node dist/index.js
