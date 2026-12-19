/**
 * Набор модуля (учебник, глава 7): всё, что модуль из modules/ берёт из ядра сервера, — только отсюда (`@hub/kit`).
 * Модуль не лезет во внутренности apps/hub: что здесь нет — то ядро модулям не обещает. Добавить сюда — осознанно,
 * одной строкой, когда это понадобилось модулю. Экран отсюда не импортирует ничего, кроме типов.
 */

// Серверные функции: функция вошедшего сотрудника и открытая (http/rpc.ts)
export { fn, openFn, type FnMeta } from './http/rpc.js';
// База: пул в контексте бизнеса (RLS), запрос, транзакция, числа из pg
export { pool, query } from './db/pool.js';
export { withTx, num, numOrNull, type Db } from './core/lib/db.js';
// Поиск по тексту: строка для LIKE с экранированием % и _
export { likeContains } from './core/lib/like.js';
// Вошедший сотрудник (context.user в серверной функции)
export type { AuthUser } from './middleware/auth.js';
// Ошибка с кодом ответа и полем формы — экран показывает её под полем
export { HttpError } from './middleware/errors.js';
// Аудит и живые данные (тему функции объявляют в meta.live; changed — для тем других разделов)
export { audit } from './core/lib/audit.js';
export { changed } from './core/live/index.js';
// Права сотрудника вне meta (часть ответа — только тем, у кого есть право)
export { can, seesShiftMoney } from './middleware/auth.js';
// Смена и время бизнеса; деньги смены считает ядро (их же берут «Отчёты» и сводка в шапке)
export { getOpenShift, requireOpenShift } from './core/lib/shift.js';
export { shiftSummary } from './core/reports/index.js';
export type { Channel as CashChannel } from './core/reports/reports.filter.js';
// Настройки бизнеса (чек-листы смены и т. п.) и товары (сумма строки продажи)
export { getSettings } from './core/lib/settings.js';
export { lineAmount } from './core/products/index.js';
export { businessDayRange } from './core/lib/period.js';
export { todayInBusinessTz } from './core/lib/clock.js';
