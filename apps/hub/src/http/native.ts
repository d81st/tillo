import etag from 'etag';
import fresh from 'fresh';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { apiHeaders, sharedMiddleware } from './shared.js';
import { withBusinessContext } from '../db/pool.js';
import { authenticate, can, type AuthUser } from '../middleware/auth.js';
import { errorResponse, HttpError } from '../middleware/errors.js';
import { claimRequest, finishClaim, releaseClaim } from '../middleware/idempotency.js';
import { MODULE_LABELS, type ModuleKey } from '../core/lib/modules.js';
import type { Permission } from '../core/lib/permissions.js';
import { RateLimited, type RateLimiter } from './rate-limit.js';
import { collectChanges, publishChanges } from '../core/live/index.js';
import type { AnyRouter } from '@tillo/rpc/server';
import { mountServerFns } from './rpc.js';

/**
 * Родные маршруты Fastify (docs/STACK_REVIEW.md, раздел 7). Все модули сайта — здесь (Express убран 12.12);
 * модуль подключается строкой в NATIVE_ROUTES (server.ts). Ответы те же, что были у Express:
 * - заголовки защиты, сжатие, CORS и «не хранить» — общие функции из http/shared.ts;
 * - тело JSON — как express.json: до 200 КБ, только объект или массив, пустое тело — {}, тело другого типа не читается;
 * - ошибки — та же errorResponse (коды и тексты), ETag и 304 — как у Express;
 * - вход, модуль и права — та же authenticate и can(); вход нужен по умолчанию, открытый адрес — только явно (open);
 * - запрос идёт в контексте бизнеса сотрудника (RLS), ключ повтора — тот же, что у asyncHandler.
 */

declare module 'fastify' {
  interface FastifyRequest {
    /** Вошедший сотрудник (после проверки входа) */
    user?: AuthUser;
  }
}

export interface RouteOptions {
  /** Нужно одно из прав (как requirePerm) */
  perms?: Permission[];
  /** Модуль бизнеса должен быть включён (как requireModule); несколько — все, проверяются по порядку */
  module?: ModuleKey | ModuleKey[];
  /** Своя проверка сотрудника после прав (например, «только владелец»): бросает HttpError */
  guard?: (user: AuthUser) => void;
  /** Своя проверка сотрудника до прав (как middleware перед requirePerm у Express, например «владелец не ведёт игры») */
  preGuard?: (user: AuthUser) => void;
  /** Ограничение частоты (http/rate-limit.ts): у открытого адреса — первым, у адреса со входом — после входа, модуля, прав и guard (как в Express) */
  rateLimit?: RateLimiter;
  /**
   * Тело не JSON, а байты (как express.raw): тип ('*' — любой, кроме JSON) и предел в байтах. Тело другого типа — пустой объект.
   * Вход и права у такого адреса проверяются до чтения тела (как authRequired перед express.raw): без входа файл не принимается.
   */
  raw?: { type: string; limit: number; parse?: (bytes: Buffer, contentType: string) => unknown };
  /** Адрес без входа — только осознанно (проверка безопасности в api.test.ts сверяет список открытых) */
  open?: boolean;
}

/** Обработчик возвращает тело ответа (JSON). Свой ответ (файл) — через reply, тогда вернуть reply */
export type Handler = (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface NativeRouter {
  get(path: string, opts: RouteOptions, handler: Handler): void;
  post(path: string, opts: RouteOptions, handler: Handler): void;
  put(path: string, opts: RouteOptions, handler: Handler): void;
  patch(path: string, opts: RouteOptions, handler: Handler): void;
  delete(path: string, opts: RouteOptions, handler: Handler): void;
}

/** Маршруты модуля: `export const auditRoutes: NativeRoutes = (r) => { r.get('/', { perms: [...] }, async (req) => …) }` */
export type NativeRoutes = (r: NativeRouter) => void;

/** Модули на родных маршрутах: [префикс адреса, маршруты] */
export type NativeMounts = ReadonlyArray<readonly [prefix: string, routes: NativeRoutes]>;

function router(add: (method: Method, path: string, opts: RouteOptions, handler: Handler) => void): NativeRouter {
  return {
    get: (p, o, h) => add('GET', p, o, h),
    post: (p, o, h) => add('POST', p, o, h),
    put: (p, o, h) => add('PUT', p, o, h),
    patch: (p, o, h) => add('PATCH', p, o, h),
    delete: (p, o, h) => add('DELETE', p, o, h),
  };
}

/** Общие настройки для части маршрутов (модуль отрасли у всех адресов раздела): свои настройки адреса — поверх */
export function withDefaults(r: NativeRouter, base: RouteOptions): NativeRouter {
  return router((method, path, opts, handler) => {
    const m = method.toLowerCase() as 'get' | 'post' | 'put' | 'patch' | 'delete';
    r[m](path, { ...base, ...opts }, handler);
  });
}

/** Все родные адреса с правами — для проверок безопасности (api.test.ts обходит их все) */
export function listNativeRoutes(mounts: NativeMounts): Array<{ method: string; path: string; perms: string[] | null; open: boolean }> {
  const out: Array<{ method: string; path: string; perms: string[] | null; open: boolean }> = [];
  for (const [prefix, routes] of mounts) {
    routes(router((method, path, opts) => out.push({ method, path: prefix + path, perms: opts.perms ?? null, open: !!opts.open })));
  }
  return out;
}

const JSON_TYPE = 'application/json; charset=utf-8';
const READ = new Set(['GET', 'HEAD']);

/** Ответ JSON как у res.json: строка, null и число — тоже JSON, а не текст */
function sendJson(reply: FastifyReply, body: unknown): FastifyReply {
  return reply.type(JSON_TYPE).send(body === undefined ? undefined : JSON.stringify(body));
}

function parseError(): Error {
  return Object.assign(new Error('Неверный JSON'), { statusCode: 400, type: 'entity.parse.failed' });
}

/** Плагин Fastify: общий порядок обработки, маршруты модулей и серверные функции (http/rpc.ts) */
export function nativeApi(mounts: NativeMounts, opts: { serverFns?: AnyRouter } = {}) {
  return async (api: FastifyInstance) => {
    // Те же заголовки защиты, сжатие и CORS, что у Express; затем «не хранить» и время сервера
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

    // Тело — как express.json({ limit: '200kb' }): строгий JSON, пустое тело — {}, тело другого типа не читается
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

    // ETag и 304 — как у Express: метка у каждого ответа с телом, а опрос без изменений (GET, 2xx) получает пустой 304
    api.addHook('onSend', async (request, reply, payload) => {
      if ((reply as unknown as Record<symbol, boolean>)[NO_ETAG] || reply.hasHeader('etag') || (typeof payload !== 'string' && !Buffer.isBuffer(payload))) return payload;
      const tag = etag(payload, { weak: true });
      reply.header('ETag', tag);
      const s = reply.statusCode;
      if (!READ.has(request.method) || !((s >= 200 && s < 300) || s === 304) || !fresh(request.headers, { etag: tag })) return payload;
      reply.code(304);
      reply.removeHeader('content-type');
      // null — Fastify не ставит Content-Length, как и Express у 304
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
              // Свой разбор тела — только у этого адреса; вход и права — до чтения тела
              void scope.register(async (own) => {
                if (raw.type === '*') own.removeContentTypeParser('*');
                own.addContentTypeParser(raw.type, { parseAs: 'buffer', bodyLimit: raw.limit }, (req, body, done) => {
                  if (!raw.parse) return done(null, body);
                  try {
                    done(null, raw.parse(body as Buffer, req.headers['content-type'] ?? ''));
                  } catch (e) {
                    done(e as Error, undefined);
                  }
                });
                own.route({
                  method,
                  url: path,
                  preParsing: async (request, reply, payload) => {
                    // Тело JSON у Express читалось до входа (express.json — общий): тогда порядок прежний, проверка — в обработчике
                    if (!JSON_BODY.test(request.headers['content-type'] ?? '')) {
                      await check(opts, request, reply);
                      (request as unknown as Record<symbol, boolean>)[CHECKED] = true;
                    }
                    return payload;
                  },
                  handler: wrap(opts, handler, topic),
                });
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

/** Вход, модуль, права и лимит — в том же порядке, что authRequired → requireModule → requirePerm → rateLimit у Express */
async function check(opts: RouteOptions, request: FastifyRequest, reply: FastifyReply) {
  // Как у Express: у адреса без входа лимит — первым, у адреса со входом — после входа и прав (запрос без входа не считается)
  if (opts.rateLimit && opts.open) await opts.rateLimit(request, reply);
  if (opts.open) return;
  const user = await authenticate(request.headers.authorization, request.method, request.url.split('?')[0]);
  request.user = user;
  // Для строки журнала (server.ts): там виден только исходный запрос Node.js
  (request.raw as { user?: AuthUser }).user = user;
  for (const m of opts.module === undefined ? [] : ([] as ModuleKey[]).concat(opts.module)) {
    if (!user.modules.includes(m)) throw new HttpError(403, `Модуль «${MODULE_LABELS[m]}» выключен в настройках клуба`, 'MODULE_OFF');
  }
  opts.preGuard?.(user);
  if (opts.perms && !opts.perms.some((p) => can(user, p))) throw new HttpError(403, 'Недостаточно прав для этого действия', 'FORBIDDEN');
  opts.guard?.(user);
  if (opts.rateLimit) await opts.rateLimit(request, reply);
}

/** Проверки (если ещё не пройдены до чтения тела), затем контекст бизнеса и ключ повтора — как asyncHandler */
const CHECKED = Symbol('checked');
const JSON_BODY = /^\s*application\/json\s*(;|$)/i;

function wrap(opts: RouteOptions, handler: Handler, topic: string) {
  return async (request: FastifyRequest, reply: FastifyReply) => {
    if (!(request as unknown as Record<symbol, boolean>)[CHECKED]) await check(opts, request, reply);
    const user = request.user;
    const run = () => respond(request, reply, handler, topic);
    return user ? withBusinessContext(user.businessId, run, user.id) : run();
  };
}

const NO_ETAG = Symbol('noEtag');

/**
 * Отдать файл как res.set(...) + res.end(bytes) у Express: свои заголовки, без ETag и 304.
 * Content-Type с типом text/* или JSON получает charset=utf-8, как у res.set Express.
 */
export function sendBytes(reply: FastifyReply, bytes: Buffer, headers: Record<string, string>): FastifyReply {
  const out = { ...headers };
  const ct = out['Content-Type'];
  if (ct && !/;\s*charset\s*=/i.test(ct) && /^(text\/|application\/(javascript|json))/i.test(ct.split(';')[0])) out['Content-Type'] = `${ct}; charset=utf-8`;
  (reply as unknown as Record<symbol, boolean>)[NO_ETAG] = true;
  return reply.headers(out).send(bytes);
}

async function respond(request: FastifyRequest, reply: FastifyReply, handler: Handler, topic: string): Promise<FastifyReply> {
  // Как express.json: у запроса без тела (и у GET) тело — пустой объект, а не undefined
  if (request.body === undefined || request.body === null) request.body = {};
  const claim = await claimRequest(request.raw, request.user, request.method, request.url, request.body);
  if (claim?.replay) {
    reply.header('Idempotent-Replayed', 'true').code(claim.replay.status);
    return claim.replay.body === undefined ? reply.send() : sendJson(reply, claim.replay.body);
  }
  let result: unknown;
  // Изменения, отмеченные обработчиком (changed), уходят экранам только после успешного ответа
  const work = collectChanges(() => handler(request, reply));
  try {
    result = await work.result;
  } catch (err) {
    if (claim) await releaseClaim(claim);
    throw err;
  }
  // Обработчик ответил сам (файл) — повтором такой ответ не отдать
  const own = result === reply || reply.sent;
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
