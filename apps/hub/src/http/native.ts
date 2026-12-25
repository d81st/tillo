import etag from 'etag';
import fresh from 'fresh';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { apiHeaders, sharedMiddleware } from './shared.js';
import { withBusinessContext } from '../db/pool.js';
import { authenticate, type AuthUser } from '../middleware/auth.js';
import { errorResponse, HttpError } from '../middleware/errors.js';
import { claimRequest, finishClaim, releaseClaim } from '../middleware/idempotency.js';
import { RateLimited, type RateLimiter } from './rate-limit.js';
import { withClaim } from '../core/lib/claim.js';
import { collectChanges, countWrite, publishChanges } from '../core/live/index.js';
import type { AnyRouter } from '@tillo/rpc/server';
import { mountServerFns } from './rpc.js';

/**
 * Адреса API, которые не стали серверными функциями: протоколы касс и устройств, уведомления Telegram, Click и Payme, картинки, живой канал.
 * Всё остальное — функции (http/rpc.ts): права и модули проверяются там. Адрес подключается строкой в NATIVE_ROUTES (server.ts). Общее для всех:
 * - заголовки защиты, сжатие, CORS и «не хранить» (http/shared.ts);
 * - тело — JSON до 200 КБ, только объект или массив; пустое — {}; тело другого типа не читается;
 * - ошибки — errorResponse; ETag у каждого ответа, а опрос без изменений получает пустой 304;
 * - вход нужен по умолчанию, открытый адрес — только явно (open);
 * - запрос идёт в контексте бизнеса сотрудника (RLS); повтор с тем же ключом отдаёт запомненный ответ.
 */

declare module 'fastify' {
  interface FastifyRequest {
    /** Вошедший сотрудник (после проверки входа) */
    user?: AuthUser;
    /** Вызов по ключу API (http/public-api.ts): от чьего имени. Ставит только он — после проверки ключа */
    apiUser?: AuthUser;
  }
}

export interface RouteOptions {
  /** Ограничение частоты (http/rate-limit.ts): у открытого адреса — первым, у адреса со входом — после входа */
  rateLimit?: RateLimiter;
  /** Тело не JSON (форма Click): тип, предел в байтах и свой разбор */
  raw?: { type: string; limit: number; parse: (bytes: Buffer, contentType: string) => unknown };
  /** Адрес без входа — только осознанно (проверка безопасности в api.test.ts сверяет список открытых) */
  open?: boolean;
}

/** Обработчик возвращает тело ответа (JSON). Свой ответ (файл) — через reply, тогда вернуть reply */
export type Handler = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

type Method = 'GET' | 'POST' | 'PUT';

export interface NativeRouter {
  get(path: string, opts: RouteOptions, handler: Handler): void;
  post(path: string, opts: RouteOptions, handler: Handler): void;
  put(path: string, opts: RouteOptions, handler: Handler): void;
}

/** Адреса модуля: `export const healthRoutes: NativeRoutes = (r) => { r.get('/', { open: true }, async () => …) }` */
export type NativeRoutes = (r: NativeRouter) => void;

/** [префикс адреса, адреса модуля] */
export type NativeMounts = ReadonlyArray<readonly [prefix: string, routes: NativeRoutes]>;

function router(add: (method: Method, path: string, opts: RouteOptions, handler: Handler) => void): NativeRouter {
  return {
    get: (p, o, h) => add('GET', p, o, h),
    post: (p, o, h) => add('POST', p, o, h),
    put: (p, o, h) => add('PUT', p, o, h),
  };
}

/** Общие настройки всех адресов раздела; свои настройки адреса — поверх */
export function withDefaults(r: NativeRouter, base: RouteOptions): NativeRouter {
  return router((method, path, opts, handler) => r[method.toLowerCase() as 'get' | 'post' | 'put'](path, { ...base, ...opts }, handler));
}

/** Все адреса — для проверок безопасности (api.test.ts обходит их все) */
export function listNativeRoutes(mounts: NativeMounts): Array<{ method: string; path: string; open: boolean }> {
  const out: Array<{ method: string; path: string; open: boolean }> = [];
  for (const [prefix, routes] of mounts) routes(router((method, path, opts) => out.push({ method, path: prefix + path, open: !!opts.open })));
  return out;
}

const JSON_TYPE = 'application/json; charset=utf-8';
const READ = new Set(['GET', 'HEAD']);

/** Ответ — всегда JSON: строка, null и число тоже */
function sendJson(reply: FastifyReply, body: unknown): FastifyReply {
  return reply.type(JSON_TYPE).send(body === undefined ? undefined : JSON.stringify(body));
}

function parseError(): Error {
  return Object.assign(new Error('Неверный JSON'), { statusCode: 400, type: 'entity.parse.failed' });
}

/** Плагин Fastify: общий порядок обработки, маршруты модулей и серверные функции (http/rpc.ts) */
export function nativeApi(mounts: NativeMounts, opts: { serverFns?: AnyRouter } = {}) {
  return async (api: FastifyInstance) => {
    // Заголовки защиты, сжатие и CORS; затем «не хранить» и время сервера
    const chain = [...sharedMiddleware, apiHeaders];
    api.addHook('onRequest', (request, reply, done) => {
      let i = 0;
      const next = (err?: unknown) => {
        if (err) return done(err as Error);
        const mw = chain[i++];
        if (!mw) return done();
        mw(request.raw, reply.raw, next);
      };
      next();
    });

    // Тело — только объект или массив JSON; пустое — {}
    api.removeAllContentTypeParsers();
    api.addContentTypeParser('application/json', { parseAs: 'string', bodyLimit: 200 * 1024 }, (_req, body, done) => {
      const text = body as string;
      if (text.length === 0) return done(null, {});
      const first = text.trimStart()[0];
      if (first !== '{' && first !== '[') return done(parseError(), undefined);
      try {
        done(null, JSON.parse(text));
      } catch {
        done(parseError(), undefined);
      }
    });
    api.addContentTypeParser('*', (_req, payload, done) => {
      payload.resume();
      payload.once('end', () => done(null, {}));
      payload.once('error', (e) => done(e, undefined));
    });

    // Метка (ETag) у каждого ответа с телом; опрос без изменений (GET, 2xx) получает пустой 304. Читающая серверная функция (POST с пометкой X-Tillo-Read, http/rpc.ts) — так же: экран опрашивает и её
    api.addHook('onSend', async (request, reply, payload) => {
      if (reply.hasHeader('etag') || (typeof payload !== 'string' && !Buffer.isBuffer(payload))) return payload;
      const tag = etag(payload, { weak: true });
      reply.header('ETag', tag);
      const s = reply.statusCode;
      const read = READ.has(request.method) || reply.getHeader('x-tillo-read') === '1';
      if (!read || !((s >= 200 && s < 300) || s === 304) || !fresh(request.headers, { etag: tag })) return payload;
      reply.code(304);
      reply.removeHeader('content-type');
      // null — без Content-Length: у 304 тела нет
      return null;
    });

    api.setErrorHandler((err, request, reply) => {
      if (err instanceof RateLimited) return sendJson(reply.code(429), err.body);
      const fst = (err as { code?: string }).code;
      const e =
        fst === 'FST_ERR_CTP_BODY_TOO_LARGE'
          ? Object.assign(new Error('Слишком большой запрос'), { type: 'entity.too.large' })
          : fst?.startsWith('FST_ERR') && (err as { statusCode?: number }).statusCode! < 500
            ? new HttpError((err as { statusCode: number }).statusCode, 'Неверный запрос')
            : err;
      const user = request.user;
      const { status, body } = errorResponse(e, {
        method: request.method,
        path: request.url.split('?')[0],
        businessId: user?.businessId,
        userId: user?.id,
        requestId: request.id,
      });
      sendJson(reply.code(status), body);
    });

    for (const [prefix, routes] of mounts) {
      // Тема живых данных модуля: адрес без /api/ («sales»); успешный изменяющий запрос сообщает о ней экранам
      const topic = prefix.replace(/^\/api\//, '');
      await api.register(
        async (scope) => {
          routes(
            router((method, path, opts, handler) => {
              const raw = opts.raw;
              if (!raw) return void scope.route({ method, url: path, handler: wrap(opts, handler, topic) });
              // Свой разбор тела — только у этого адреса
              void scope.register(async (own) => {
                own.addContentTypeParser(raw.type, { parseAs: 'buffer', bodyLimit: raw.limit }, (req, body, done) => {
                  try {
                    done(null, raw.parse(body as Buffer, req.headers['content-type'] ?? ''));
                  } catch (e) {
                    done(e as Error, undefined);
                  }
                });
                own.route({ method, url: path, handler: wrap(opts, handler, topic) });
              });
            }),
          );
        },
        { prefix },
      );
    }
    // Серверные функции — в той же области: те же заголовки, разбор JSON, ETag и обработчик ошибок
    if (opts.serverFns) mountServerFns(api, opts.serverFns);
  };
}

/** Вход (если адрес не открытый), лимит частоты, контекст бизнеса и ключ повтора — вокруг обработчика */
function wrap(opts: RouteOptions, handler: Handler, topic: string) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!opts.open) {
      request.user = await authenticate(request.headers.authorization, request.method, request.url.split('?')[0]);
      // Для строки журнала (server.ts): там виден только исходный запрос Node.js
      (request.raw as { user?: AuthUser }).user = request.user;
    }
    if (opts.rateLimit) await opts.rateLimit(request, reply);
    const user = request.user;
    const run = () => respond(request, reply, handler, topic);
    return user ? withBusinessContext(user.businessId, run, user.id) : run();
  };
}

async function respond(request: FastifyRequest, reply: FastifyReply, handler: Handler, topic: string): Promise<FastifyReply> {
  // У запроса без тела (и у GET) тело — пустой объект, а не undefined
  if (request.body === undefined || request.body === null) request.body = {};
  const claim = await claimRequest(request.raw, request.user, request.method, request.url, request.body);
  if (claim?.replay) {
    reply.header('Idempotent-Replayed', 'true').code(claim.replay.status);
    return claim.replay.body === undefined ? reply.send() : sendJson(reply, claim.replay.body);
  }
  let result: unknown;
  // Изменения, отмеченные обработчиком (changed), уходят экранам только после успешного ответа
  const work = withClaim(claim && { ...claim.owner, key: claim.key }, () => collectChanges(() => handler(request, reply)));
  try {
    result = await work.result;
  } catch (err) {
    if (claim) await releaseClaim(claim);
    throw err;
  }
  // Обработчик ответил сам (файл) — повтором такой ответ не отдать
  const own = result === reply || reply.sent;
  if (!READ.has(request.method)) countWrite(request.user?.businessId);
  if (!own) sendJson(reply, result);
  if (claim) await finishClaim(claim, reply.statusCode, !own && (result !== undefined || reply.statusCode === 204), result);
  if (reply.statusCode < 400) {
    if (!READ.has(request.method)) {
      const mine = work.changes.get(null) ?? new Set<string>();
      work.changes.set(null, mine.add(topic));
    }
    publishChanges(work.changes, request.user?.businessId ?? null);
  }
  return reply;
}
