# Глава 7. Пилот: модуль в одной папке («Расходы»)

## Зачем

Главы 4–6 построили основу: одна установка пакетов, сервер одним файлом, серверные функции. Пилот проверяет её на
настоящем разделе — небольшом, но живом: «Расходы» пишут на кассе каждый день, их читают «Смена» и отчёты. После
пилота модуль — одна папка, а не две половины в `apps/hub/src/core/expenses` и `apps/desk/src/core/expenses`;
экран и сервер связаны типами, а не строкой адреса.

## Как сделано

### Папка модуля — `modules/expenses/`

| Файл | Было | Что внутри |
|---|---|---|
| `expenses.manifest.ts` | `apps/hub/src/core/expenses/` | модуль, права (`git mv`) |
| `expenses.types.ts` | `expenses.types.ts` на сервере и отдельно на экране | постоянные (`EXPENSE_CATEGORIES`) и типы данных — **один раз** |
| `expenses.schema.ts` | `apps/hub/src/core/expenses/` | проверка входа: `listExpensesSchema`, `createExpenseSchema`, `expenseIdSchema` |
| `expenses.service.ts` | `apps/hub/src/core/expenses/` | SQL без изменений, импорты — из `@hub/kit` |
| `expenses.server.ts` | `expenses.routes.ts` (3 адреса) | три функции: `list` (чтение), `create`, `remove` |
| `expenses.page.solid.tsx`, `components/ExpenseSheet.solid.tsx` | `apps/desk/src/core/expenses/` | экран и окно (`git mv`), вызовы — `rpc.expenses.*` |

Удалены: `expenses.routes.ts`, оба `expenses.types.ts`, `expenses.api.ts` экрана, `index.ts` обоих разделов; адреса
`/api/expenses` больше нет — им пользовался только сайт.

Серверные функции целиком:

```ts
const expenses = fn.meta({ module: 'expenses', live: ['expenses'] });
export const expensesFns = {
  list: expenses.meta({ perms: ['expenses.manage', 'reports.view'] }).route({ method: 'GET' })
    .input(listExpensesSchema).handler(({ input }) => listExpenses(input)),
  create: expenses.meta({ perms: ['expenses.manage'] })
    .input(createExpenseSchema).handler(({ input, context }) => createExpense(input, context.user.id)),
  remove: …,
};
```

Экран — было и стало:

```ts
// было: адрес строкой, тип ответа выбирает экран
fetch: ([from, to, c]) => expensesApi.listExpenses<Resp>(from, to, c ? `&category=${c}` : ''),
// стало: тип ответа — с сервера, неверное поле — ошибка сборки
fetch: ([from, to, c]) => rpc.expenses.list({ from, to, category: c || undefined }),
```

### Набор модуля — `apps/hub/src/kit.ts` (`@hub/kit`)

Модуль из `modules/` берёт из ядра сервера **только** то, что перечислено в наборе: `fn`/`openFn`, `pool`/`query`,
`withTx`, `num`, `HttpError`, `audit`, `changed`, смена, время бизнеса. Это граница: ядро обещает модулям только набор,
а не свои внутренности; модуль, которому чего-то не хватает, добавляет одну строку в набор — осознанно.

### Подключения

- `apps/hub/src/server-fns.ts` — ветка `expenses: expensesFns`.
- `apps/hub/tsconfig.json` — путь `@hub/kit` и проверка всех `modules/**/*.ts`; `apps/desk/tsconfig.json` — `@hub/kit`
  (только ради типов: Vite такого пути не знает, значит, серверный код в сборку экранов не попадёт).
- `apps/hub/scripts/build-server.mjs` — дополнение esbuild вшивает `@hub/kit` и `@modules/…` (см. грабли).
- `apps/desk/src/core/core.screen.ts` — страница `@modules/expenses/expenses.page.solid`;
  «Смена» (`core/shift/shift.page.solid.tsx`) — `rpc.expenses.list({ shiftId })` и окно из модуля.
- `apps/desk/src/index.css` — `@source '../../../modules'` (см. грабли).
- `modules/eslint.config.mjs` — ESLint для модулей (серверные файлы — правила сервера, экраны — правила Solid; типы —
  из проектов приложений); в CI — шаг «ESLint модулей».

### Тесты и сверка

- `apps/hub/src/api.test.ts`: помощник `rpc(token)` — тот же клиент, что у экранов. Новый тест «расходы (серверные
  функции)…»: права, вход данных (текст схемы под полем), запись в открытую смену, дата приходит датой, отбор по
  категории, способу оплаты и смене, мягкое удаление с аудитом, 404 при повторе, запрет для сданной смены, живая тема.
  Старые места (`POST /expenses` в отчёте, «модуль выключен») — на вызовах функций.
- `scripts/parity/scenarios/expenses.mjs` — сверка старой (на адресах) и новой (на функциях) сборки, каждая со своим
  сервером на одной базе: список, окно, ошибка суммы, добавление, отбор, подтверждение удаления, удаление, «Смена»,
  телефон. Итог: всё совпало пиксель в пиксель, кроме минуты в строке нового расхода (стороны добавляли его в разные
  минуты); фокус совпал на каждом шаге, ошибок страницы нет.

## Грабли

- **Tailwind не видит `modules/`.** Tailwind 4 сам ищет классы только в папке приложения. Страница переехала — и её
  особые классы (`lg:grid-cols-[290px_minmax(0,1fr)]`) пропали из CSS: блок «По категориям» растянулся во всю ширину.
  Проверка типов и тесты этого не видят — поймала только сверка снимков. Лечение — `@source '../../../modules'`.
  **Вывод: сверка «было — стало» обязательна и для «чистого» переезда файлов.**
- **esbuild берёт tsconfig, ближайший к файлу.** У `modules/` своего нет, поэтому пути `@hub/kit` и `@modules/…`
  внутри модуля esbuild не знает, а с `packages: 'external'` молча считает их внешними пакетами — сборка «проходит»,
  сервер падает при запуске. Дополнение `own-packages` в `build-server.mjs` разрешает эти пути явно. Проверка: в
  `dist/server.js` нет строк `from "@hub` и `from "@modules`.
- **Значение из файла со схемой тянет zod в браузер.** Окно брало список категорий из `expenses.schema.ts` — вместе с ним
  в сборку экранов поехала бы вся библиотека zod. Поэтому постоянные и типы — в `expenses.types.ts` без библиотек, а
  схемы — отдельно; экран из схем берёт только `import type`. Проверка: в сборке нет `ZodError` и серверных строк.
- **Проверка типов экранов теперь видит часть сервера.** Тип дерева функций тянет за собой `@hub/kit` и всё, что он
  импортирует: в проект экранов добавилось ~300 файлов (141 — сервера), проверка стала дольше на ~1 с (13,4 с против
  12,3 с). Терпимо; если вырастет — облегчать набор (`kit.ts`) или перейти на описание функций отдельно от реализации
  (contract-first в oRPC).
- **Тесты с отбором по имени не работают в `api.test.ts`.** Тесты идут цепочкой: смену открывает первый тест. Запуск
  одного теста (`--test-name-pattern`) падает на «смена не открыта» — гонять весь файл.
- **Даты.** Протокол oRPC передаёт `Date` датой; тип `Expense.createdAt` теперь `Date`, а `formatDateTime` принимает и
  строку, и дату — на экране ничего менять не пришлось. В других модулях — проверять места, где дату разбирают из строки.
- **Подписи кнопок в сценарии сверки.** «Чипы» и переключатели — не `button` по роли: искать по тексту
  (`getByText('Аренда', { exact: true })`). Перед вводом суммы ставить курсор в поле явно: после нажатия «Добавить» с
  пустой суммой фокус уходит с поля.

## Как перенести следующий модуль (по этому образцу)

1. `git mv` манифест, схему, сервис, экран и окна в `modules/<модуль>/`; общие типы — в `<модуль>.types.ts`.
2. Импорты сервиса — из `@hub/kit` (не хватает — добавить в набор); экрана — `@/…`.
3. `<модуль>.server.ts`: функция на каждый адрес; чтение — `.route({ method: 'GET' })`; `meta.live` — темы.
4. Строка в `server-fns.ts`; адреса модуля и `NATIVE_ROUTES` — убрать, если ими пользуется только сайт.
5. Экран и другие разделы, что звали адреса модуля, — на `rpc.<модуль>.*`.
6. Тесты — на `rpc(token)`; сценарий сверки в `scripts/parity/scenarios/`; прогнать «было — стало».

## Как проверить

1. `cd apps/hub && npx tsc --noEmit && npm run lint && TEST_DATABASE_URL=… npm test`.
2. `cd apps/desk && npx tsc -b && npm run lint && npx vite build`; `cd modules && npx eslint .`.
3. `bash scripts/build.sh`, затем в `apps/hub/dist/server.js` нет `from "@hub` / `from "@modules`, а в
   `apps/desk/dist/assets` нет `ZodError` и серверных текстов.
4. Сверка: старая сборка (`git worktree add … <коммит до переноса>`, `bash scripts/build.sh`) и новая — каждая
   своим `bash scripts/start.sh` на своём порту с одной тестовой базой;
   `PARITY_OLD=http://localhost:3101 PARITY_NEW=http://localhost:3102 node scripts/parity/parity.mjs scripts/parity/scenarios/expenses.mjs <папка>`,
   затем `pixdiff.py` и `domdiff.py`.
