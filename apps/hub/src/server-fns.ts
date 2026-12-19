/**
 * Дерево серверных функций Tillo (учебник, глава 6): ветка — модуль (`modules/<модуль>/<модуль>.server.ts`), лист —
 * функция. Адрес — POST /api/rpc/<модуль>/<функция>; экран вызывает `rpc.<модуль>.<функция>(...)` и берёт отсюда
 * только тип (`import type { ServerFns }`) — серверный код в браузер не попадает.
 */
export const SERVER_FNS = {};

export type ServerFns = typeof SERVER_FNS;
