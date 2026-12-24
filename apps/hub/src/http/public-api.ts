import { fromRpcError, listProcedures, type AnyRouter } from '@tillo/rpc/server';
import type { FastifyRequest } from 'fastify';
import { apiUser, countCall, keyFrom, me, openSession, sessionSchema, type ApiKey } from '../core/api/index.js';
import { errorResponse, HttpError, parseBody } from '../middleware/errors.js';
import type { NativeRoutes } from './native.js';
import { RateLimited, rateLimit } from './rate-limit.js';
import type { FnMeta } from './rpc.js';

/**
 * API для своего сайта или приложения бизнеса: `POST /api/v1/<ветка>/<функция>` (учебник, глава 60).
 * Те же серверные функции, что зовут наши экраны, со всеми их проверками, — но обычный JSON туда и обратно и вход по ключу.
 * Что открыто — api-fns.ts; описание по стандарту OpenAPI — `GET /api/v1/openapi.json` (собирает scripts/openapi.mjs).
 */

const tooMany = { error: 'Слишком много запросов — подождите минуту', code: 'RATE_LIMIT' };
const byKey = (req: FastifyRequest) => String(keyOf.get(req)?.id);
const keyOf = new WeakMap<FastifyRequest, ApiKey>();
/** До проверки ключа — по адресу: выдуманные ключи не должны нагружать базу */
const ipLimiter = rateLimit({ windowMs: 60_000, limit: 1200, message: tooMany });
const keyLimiter = rateLimit({ windowMs: 60_000, limit: 300, key: byKey, message: tooMany });
/** Входы сотрудников приходят с одного адреса — сервера клиента, поэтому считаем по ключу и только неудачные */
const loginLimiter = rateLimit({ windowMs: 15 * 60_000, limit: 60, key: byKey, skipSuccessfulRequests: true, message: { error: 'Слишком много неудачных входов — подождите 15 минут', code: 'RATE_LIMIT' } });

/** Функция годится для чужого сайта: обычный JSON в обе стороны и вход по ключу */
export const apiFunctions = (router: AnyRouter) =>
  listProcedures<FnMeta>(router).filter((p) => !p.meta.open && !p.meta.fileOutput && !p.meta.fileLimit && !p.meta.setsCookie && !p.inputKeys.some((k) => k === 'file' || k === 'photo'));

export const publicApiRoutes =
  (router: AnyRouter, description: () => Promise<unknown>): NativeRoutes =>
  (r) => {
    const fns = new Map(apiFunctions(router).map((p) => [p.path.join('/'), p]));

    r.get('/openapi.json', { open: true, rateLimit: ipLimiter }, async (_req, reply) => {
      // Описание одно для всех и без данных — его читают и браузерные просмотрщики OpenAPI с других адресов
      reply.header('Cache-Control', 'public, max-age=300').header('Access-Control-Allow-Origin', '*');
      return description();
    });

    r.post('/*', { open: true, rateLimit: ipLimiter }, async (request, reply) => {
      const path = (request.params as { '*': string })['*'];
      let key: ApiKey | undefined;
      let status = 200;
      try {
        key = await keyFrom(request.headers.authorization);
        keyOf.set(request, key);
        await keyLimiter(request, reply);
        if (path === 'session') {
          await loginLimiter(request, reply);
          const d = parseBody(sessionSchema, request.body);
          return await openSession(key, d.username, d.password);
        }
        const session = request.headers['x-tillo-session'];
        const user = await apiUser(key, typeof session === 'string' ? session : undefined);
        // Для строки журнала (server.ts)
        (request.raw as { user?: typeof user }).user = user;
        if (path === 'me') return me(user);
        const found = fns.get(path);
        if (!found) throw new HttpError(404, `Функции «${path.slice(0, 80)}» нет — список в /api/v1/openapi.json`, 'NO_FUNCTION');
        request.apiUser = user;
        return (await found.call(request.body, { request, reply })) ?? null;
      } catch (err) {
        // Ошибка функции уже переведена и записана в журнал (http/rpc.ts)
        const failure =
          fromRpcError(err) ??
          (err instanceof RateLimited ? { status: 429, body: err.body } : errorResponse(err, { method: 'POST', path: `/api/v1/${path}`, businessId: key?.businessId, requestId: request.id }));
        status = failure.status;
        return reply.code(status).type('application/json; charset=utf-8').send(JSON.stringify(failure.body));
      } finally {
        if (key) countCall(key, status < 400, request.ip);
      }
    });
  };
