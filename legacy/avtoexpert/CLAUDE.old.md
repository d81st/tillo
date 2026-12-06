# AvtoExpert Pro — заметки для Claude

## Договорённости

- **Общаться с пользователем только по-русски.** Сообщения коммитов тоже по-русски, как в истории репозитория. Комментарии в коде писать на том языке, на котором написан окружающий файл.
- Владелец не программист по профессии: объяснять простыми словами, без жаргона, с шагами «что нажать».
- **Работаем только в ветке `main`**, других веток и PR не создаём (решение владельца). Коммитить и пушить прямо в `main`. Если облачная сессия создала свою ветку `claude/...`, переключиться на `main`; если пуш в `main` из сессии запрещён, сказать об этом пользователю.
- Каждый пуш в `main` сразу уходит на сайт через автодеплой Render, а CI на GitHub запускается параллельно и деплой не останавливает. Поэтому проверки из раздела «Проверки перед пушем» прогонять до пуша обязательно, без исключений.
- Перед пушем прогонять тесты, линтер и проверку типов в изменённом пакете (команды ниже).
- Секреты (пароли, ключи, `DATABASE_URL`) в репозиторий и этот файл не писать. Они лежат в переменных окружения Render.

## Что это

Внутренний инструмент офиса автоэкспертизы в Узбекистане. Мастер из пяти шагов собирает данные об автомобиле и повреждениях, сервер формирует экспертное заключение `.docx` по шаблону. Заключение автоматически становится «Заполнено», когда введены все обязательные поля, и его можно скачать с дашборда.

## Стек и структура

```text
backend/    Node 22, Express 5, TypeScript (ESM), Drizzle ORM + PostgreSQL, Zod 4, docxtemplater, sharp
  src/modules/{auth,reports,experts,reference,admin}
                  index.ts наружу; <модуль>.routes.ts / .service.ts / .schema.ts
                  большой модуль: <модуль>.<часть>.ts (reports.valuation.ts, reports.photo.ts)
  src/db/         schema.ts, migrate.ts (авто-миграции при старте)
  drizzle/        SQL-миграции + meta/_journal.json
  templates/      original_example.docx — размеченный шаблон заключения
  data/           справочники (только чтение): norms-2013.json, tqy-coefficients.json, materials.json
  scripts/        markup-template.cjs → template-mbs15.cjs → template-works.cjs → template-tqy.cjs → template-details.cjs → template-damages.cjs (разметка шаблона), docx-xml.cjs,
                  docx-replace-text.cjs, import-norms.cjs (сборник норм → data/), recompute-status.ts
  tests/          unit, property, smoke, fixtures (vitest)
frontend/   React 19, Vite, TanStack Query, Zustand, react-hook-form, Tailwind 4, shadcn/ui
  src/features/{auth,reports,admin}   index.ts наружу, schema/ проверка полей
  src/shared/form/   общие поля, которыми пользуются вход, админка и заключение
  tests/          unit, ui, reports, lint (vitest + jsdom)
docs/       ARCHITECTURE, AUTH, TEMPLATES, DEPLOY — читать при работе с соответствующей частью
render.yaml, scripts/build.sh   деплой
```

Общего корневого `package.json` нет: `backend` и `frontend` ставятся и запускаются отдельно.

## Ключевые места

- **Оценка по стандарту MBS-15 (2025):** `backend/src/modules/reports/reports.valuation.ts` — все формулы износа, рыночной стоимости и надбавки; `reports.totals.ts` — суммы. Во фронтенде копия `frontend/src/features/reports/lib/valuation.ts`: править обе вместе, общие примеры в `backend/tests/fixtures/valuation-cases.json`. Подробно: `docs/ARCHITECTURE.md`. Источники от владельца: методика MBS-15 (Минюст, 05.06.2025, №3487-2), Нормы времени «Узавтотеххизмат» 2013 (11 моделей GM Uzbekistan), таблица УТС — приложение 13 стандарта MBS-15.
- **Справочники:** `backend/src/modules/reference` (нормы времени и их перевод на узбекский `data/norms-uz.json`, УТС, материалы, части автомобиля и виды повреждений `data/vehicle-parts.json`, выбор колонки норм для модели). Решения эксперта: Malibu — класс E, износ запчастей = общий износ машины, возраст в целых годах.
- **Работы шага 4 по нормам:** часы × количество × нормо-час (`reports/reports.works.ts`, копия во фронте `lib/works.ts`); суммы на сервере пересчитывает `repriceWorks` после каждого сохранения. Эксперт может вручную выбрать колонку сборника (`reports.norm_column`). Подробно: `docs/ARCHITECTURE.md`.
- **УТС:** `reference/tqy.ts` (копия во фронте `lib/tqy.ts`, общие примеры `backend/tests/fixtures/tqy-cases.json`), отметки эксперта в `reports.tqy`, сумма входит в итог. Подробно: `docs/ARCHITECTURE.md`.
- **Номер заключения и маски полей:** `ДД-N/ММ/07`, эксперт вводит только N, свободный номер подсказывает `GET /api/reports/number-info`. Маски чисел, дат, госномера и ошибки сервера у полей описаны в `docs/ARCHITECTURE.md` («Проверка полей»).
- **Страница заключения:** оглавление разделов, переход в любой раздел, панель «что осталось» и итоги (`GET /api/reports/:id/summary`), фоновое сохранение черновика (`model/draftAutosave.ts`), просмотр `/report/:id/view`. Подробно: `docs/ARCHITECTURE.md`.
- **Статус заключения:** `backend/src/modules/reports/reports.completeness.ts`. Обязательные поля, хотя бы одно повреждение (акт осмотра), правило «хотя бы одна работа» (снятие, ремонт или геометрия) и хотя бы одно фото. Статус пересчитывается после каждого сохранения и действия с фото. Отметка «Изменено после скачивания» — сравнение отпечатков `content_hash` и `issued_hash` (`reports.hash.ts`); одинаковые фото не загружаются (`reports.photo.fingerprint.ts`). Подробно: `docs/ARCHITECTURE.md`. Скачивание незаполненного заключения отдаёт 409 `report_not_complete`. Скачанное удаляется только с причиной; журнал действий — `reports/reports.events.ts`. Готовый документ кешируется в памяти по отпечатку, сборка — не больше 5 в минуту на сотрудника (`reports.cache.ts`).
- **Генерация DOCX:** `reports.document.ts` (данные для шаблона) и `reports.format.ts` (узбекская дата, деньги, сумма прописью). Плейсхолдеры описаны в `docs/TEMPLATES.md`.
- **Интерфейс:** компоненты shadcn в `frontend/src/components/ui` (добавлены вручную: реестр shadcn из контейнера недоступен, npm работает). Цвета только через токены темы (`text-muted-foreground`, `bg-card`, `border-border`), не `gray-*`/`blue-*`. Поля мастера с датой, списком, флажком и переключателем подключать через `features/reports/ui/fields/form-fields.tsx`.
- **Файлы:** `backend/src/shared/services/fileStore.ts`, драйверы `local` и `supabase`.
- **Авторизация:** JWT в HttpOnly-куках + CSRF double-submit. Access-токен живёт 15 минут, фронт продлевает его через `POST /api/session/refresh`. Сеансы в таблице `sessions` (`modules/auth/sessions.service.ts`): «Выйти» закрывает сеанс, страница «Устройства», закрывать другие сеансы — только из сеанса старше 48 ч. Роль и отключение сотрудника проверяются по базе на каждом запросе; временный пароль от администратора — пока не сменён, сервер отвечает 403 `password_change_required`. Подробно: `docs/AUTH.md`. Запросы без тела отправлять с `undefined`, а не `null`: axios превращает `null` в строку `"null"`, сервер её отвергает.

## Локальный запуск

```bash
cd backend && npm install && npm run db:migrate && npm run db:seed && npm run dev   # :3000
cd frontend && npm install && npm run dev                                          # :5173, /api проксируется на :3000
```

Нужен `backend/.env` по образцу `backend/.env.example` и локальный PostgreSQL. В облачном контейнере Claude: `service postgresql start`. Скрипты `docker:db:*` в `backend/package.json` завязаны на Windows-путь пользователя и в контейнере не работают.

## Проверки перед пушем

```bash
# backend: тестам нужны переменные окружения, как в CI; база данных не нужна
cd backend
NODE_ENV=test DATABASE_URL=postgresql://postgres:postgres@localhost:5432/avtoexpert \
JWT_SECRET=ci-platform-mvp-test-secret-at-least-32-chars-long npm test
npm run lint && npx tsc --noEmit

cd ../frontend && npm test && npm run lint:ci && npx tsc -b
```

CI (`.github/workflows/platform-mvp.yml`) гоняет то же плюс `npm audit --audit-level=high` в обоих пакетах.

## Подводные камни

- **npm 10 падает** с `Cannot read properties of null (reading 'edgesOut')` на `npm install/update/audit fix`. Обход: `npx npm@11 install`. После этого платформенные пакеты в `backend/package-lock.json` (`@esbuild/*`, `@img/*`) должны иметь `"optional": true`, иначе `npm ci` на npm 10 в CI падает с EBADPLATFORM.
- **Миграции:** схему менять в `schema.ts`, затем `npx drizzle-kit generate`. Ручные правки журнала опасны: Drizzle сверяет записи в `drizzle.__drizzle_migrations` по `created_at` = `when` из `_journal.json`.
- **Шаблон на проде лежит в Supabase Storage** (`templates/v<N>/`), а не берётся из репозитория. Добавили плейсхолдеры — увеличьте `TEMPLATE_VERSION` в `backend/src/shared/services/fileStore.ts`, иначе прод будет рендерить старую копию.
- **Шаблон DOCX:** текст в Word бывает разбит на несколько фрагментов, простая замена строки его не находит. Править через `backend/scripts/docx-replace-text.cjs`, проверять тестом `docGenerator.render.test.ts`.

## Отложено (делать только по просьбе владельца)

Владелец попросил запомнить эти задачи и не начинать их без его слова: делать вместе, когда он спросит.

- **Админка — все 4 этапа сделаны 05.10.2026** (дальше только по просьбе владельца):
  - Этап 1, учётные записи — **сделан**: вкладка «Сотрудники» (завести с временным паролем, сбросить пароль, отключить/включить, роль, завершить сеансы), кнопка «Админка» в шапке, смена своего пароля `/change-password`, защита последнего администратора. Подробно: `docs/AUTH.md`.
  - Этап 2 — **сделан**: передача заключения работнику («Все заключения» → «Передать», эксперт подбирается по ФИО или копируется), админ открывает любое заключение только для чтения и скачивает его (без отметки «выдано»); админу на сервере закрыто создание, правка и удаление заключений и экспертов (`workerOnly`). 4 тестовых заключения `admin` на проде владелец передаёт работнику сам.
  - Этап 3 — **сделан**: фильтры «Всех заключений» (работник, состояние, даты) и карточка работника `/admin/creators/:id` (сводка, эксперты, устройства, его заключения). Вкладка админки — в адресе `?tab=`.
  - Этап 4 — **сделан**: журнал действий (`report_events`: создал, изменил, скачал, передал, удалил — кто и когда) в просмотре заключения и на вкладке «Журнал» админки; скачанное заключение удаляет только его работник с причиной (остаётся в журнале). Подробно: `docs/AUTH.md`.
  - **Решения владельца:** админ — контролёр, а не исполнитель: заключения не создаёт, чужие не правит и не удаляет (запрет на сервере), видит и скачивает все. У владельца две учётные записи: админ и отдельный работник. Пароль сотруднику — временный от сайта, при входе сменить; админ чужих паролей не знает. Эксперты у каждого свои. Передачу заключений админу оставить.
- Распознавание техпаспорта по фото.
- Ждёт эксперта: проверка перевода норм (`data/norms-uz.json`) и справочника повреждений (`data/vehicle-parts.json`); таблицу Excel для проверки владелец получил 05.10.2026, правки внести в эти файлы.

## Прод

- **Сайт:** https://avtoexpert.onrender.com. Один сервис Render: Express отдаёт и API, и собранный фронт.
- **Render:** workspace `eden`, сервис `avtoexpert` (`srv-dauu6ek1nsns73fo4gig`), Франкфурт, free-план. Автодеплой при пуше в `main`. Health-check: `/health`. На free-плане сервис засыпает без трафика, первый запрос 30–60 с.
- **Supabase:** проект `avtoexpert` (`sgicqknplcgbygzunolm`, eu-central-1). Подключение через Session pooler с SSL. Приватный бакет `avtoexpert`: `photos/*` и `templates/original_example.docx`.
- **Миграции на проде** применяются сами при старте (`AUTO_MIGRATE=true`). RLS включён на всех таблицах без политик: приложение ходит под ролью `postgres`, которая RLS обходит.
- **Если деплой завис** (в логах после `node dist/server.js` тишина, потом «Port scan timeout»): это сбой контейнера Render, не кода. Лечится Cancel, затем Manual Deploy → Clear build cache & deploy.

Подробности: `docs/DEPLOY.md`.
