/**
 * Серверные функции поверх oRPC — клиентская часть (учебник, глава 6).
 *
 * Экран импортирует только *тип* дерева функций сервера (`import type`), он стирается при сборке — серверный код
 * в браузер не попадает. Вызов — как обычная функция с подсказками и проверкой типов: `await rpc.expenses.create({...})`.
 * Отправка запроса (вход, ключ повтора, обрыв связи) — функцией fetch приложения; ошибки сервера приходят в виде
 * Failure (`{ status, body: { error, ... } }`), и приложение превращает их в свою ошибку.
 */
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import type { AnyRouter, RouterClient } from '@orpc/server';
import { fromRpcError, type Failure } from './errors.js';

export { fromRpcError, type Failure } from './errors.js';

export interface ClientOptions {
  /** Адрес дерева функций. Относительный ('/api/rpc') дополняется адресом страницы — oRPC нужен полный */
  url: string;
  /** Отправка запроса (по умолчанию — fetch браузера): заголовки входа, повтор при обрыве и т. п. */
  fetch?: (request: Request) => Promise<Response>;
  /** Ошибка сервера → ошибка приложения (например, ApiError со статусом, текстом и полем) */
  toError?: (failure: Failure) => Error;
}

export function createRpcClient<R extends AnyRouter>(opts: ClientOptions): RouterClient<R> {
  const own = opts.fetch;
  const link = new RPCLink({
    url: () => new URL(opts.url, typeof location === 'undefined' ? undefined : location.href),
    fetch: own ? (request) => own(request) : undefined,
    interceptors: [
      async ({ next }) => {
        try {
          return await next();
        } catch (err) {
          const failure = opts.toError ? fromRpcError(err) : null;
          throw failure ? opts.toError!(failure) : err;
        }
      },
    ],
  });
  return createORPCClient<RouterClient<R>>(link);
}
