# Сверка «было — стало» (parity)

Чем проверяли каждый экран, перенесённый с React на Solid: одни и те же действия на старой и новой сборке, снимки
экрана, разметка, фокус и ошибки страницы — по шагам. Глава учебника — `docs/textbook/01-solid-islands.md`.

## Как запустить

1. **Сервер** с тестовой базой на порту 3000 (`apps/hub`, переменные — как в тестах API, роль `tillo_app`).
2. **Старая сборка** — из коммита до переноса, в отдельной папке (рабочая копия не трогается):
   ```bash
   git worktree add /tmp/old <коммит-до-переноса> && (cd /tmp/old && npm ci && npm run build --workspace @tillo/desk)
   npx vite preview --outDir /tmp/old/apps/desk/dist --port 4173 --strictPort   # из папки apps/desk
   ```
3. **Новая сборка**: `npm run build --workspace @tillo/desk`, затем `npx vite preview --port 4174 --strictPort` (из `apps/desk`).
   `vite preview` переправляет `/api` на порт 3000 (`vite.config.ts`).
4. **Сценарий** — по образцу `scenarios/pult.mjs` (только экраны) или `scenarios/expenses.mjs` (экраны и сервер: каждая
   сторона — свой собранный сервер `bash scripts/start.sh` на своём порту, `PARITY_OLD`/`PARITY_NEW`; учебник, глава 7), затем:
   ```bash
   node scripts/parity/parity.mjs scripts/parity/scenarios/pult.mjs /tmp/out-pult
   python3 scripts/parity/pixdiff.py /tmp/out-pult           # снимки: совпало / сколько пикселей и где
   python3 scripts/parity/domdiff.py /tmp/out-pult/steps.json --digits   # разметка и фокус
   ```

## Как читать итог

- **Снимки** совпадают пиксель в пиксель или отличаются там, где меняется время («обновлено N сек назад», идущие
  таймеры, линия «сейчас»). Иное — смотреть парой снимков рядом.
- **Разметка**: допустимые отличия — служебные атрибуты библиотек (Radix и Kobalte), разбиение текста на узлы
  (невидимо). Любое другое — ошибка переноса, исправить до отправки.
- **Фокус** обязан совпасть на каждом шаге — иначе клавиатурой пользоваться будет иначе.
- **Ошибки страницы** — пусто на обеих сторонах.

Перед выводами — сверить сторону саму с собой (`PARITY_NEW=http://localhost:4173`): что отличается «React с самим
собой» (время, анимации), то не считается отличием переноса.
