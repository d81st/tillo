/**
 * Вызов серверных функций (учебник, глава 6): `await rpc.<модуль>.<функция>(вход)` — с подсказками и проверкой типов.
 * С сервера берётся только тип дерева функций (`import type`): он стирается при сборке. Импорт значения из apps/hub
 * сборка экранов не пропустит — у неё нет пути к серверному коду, и это защита, а не недосмотр.
 * Ошибки — те же ApiError, что у api(): useFormError и тексты на экранах работают без изменений.
 */
import { createRpcClient } from '@tillo/rpc/client';
import type { ServerFns } from '../../../hub/src/server-fns';
import { apiFailure, rpcFetch } from './api';

export const rpc = createRpcClient<ServerFns>({
  url: '/api/rpc',
  fetch: rpcFetch,
  toError: ({ status, body }) => apiFailure(status, body as { error?: string; code?: string; field?: string }),
});
