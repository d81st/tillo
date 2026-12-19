/**
 * Дерево серверных функций Tillo (учебник, глава 6): ветка — модуль (`modules/<модуль>/<модуль>.server.ts`), лист —
 * функция. Адрес — POST /api/rpc/<модуль>/<функция>; экран вызывает `rpc.<модуль>.<функция>(...)` и берёт отсюда
 * только тип (`import type { ServerFns }`) — серверный код в браузер не попадает.
 */
import { expensesFns } from '@modules/expenses/expenses.server.js';

export const SERVER_FNS = {
  expenses: expensesFns,
};

export type ServerFns = typeof SERVER_FNS;
