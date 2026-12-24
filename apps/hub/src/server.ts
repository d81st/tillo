import { randomUUID } from 'node:crypto';
import qs from 'qs';
import Fastify, { LogController, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createFallback } from './http/fallback.js';
import { healthRoutes } from './http/health.js';
import { registerModules } from './modules.js';
import type { AuthUser } from './middleware/auth.js';
import { nativeApi, type NativeMounts } from './http/native.js';
import type { AnyRouter } from '@tillo/rpc/server';
import { SERVER_FNS } from './server-fns.js';
import { API_FNS } from './api-fns.js';
import { publicApiRoutes } from './http/public-api.js';
import { brandRoutes } from './core/brand/index.js';
import { devicesRoutes } from './core/devices/index.js';
import { publicPayRoutes } from './core/payments/index.js';
import { telegramRoutes } from './core/telegram/index.js';
import { clubAppRoutes, clubAppSocket } from '@modules/pchall/index.js';
import { mountSockets, type SocketMounts } from './http/sockets.js';
import { closeLiveStreams, liveRoutes } from './core/live/index.js';
import { SLOW_REQUEST_MS, callKey, recordRequest } from './core/metrics/index.js';

// Части модулей отраслей — к ядру до первого запроса (и до фоновых задач index.ts)
registerModules();

/** Все адреса API — родные маршруты Fastify (http/native.ts); Express больше нет */
export const NATIVE_ROUTES: NativeMounts = [
  ['/api/health', healthRoutes],
  ['/api/live', liveRoutes],
  ['/api/devices', devicesRoutes],
  ['/api/brand', brandRoutes],
  ['/api/v1', publicApiRoutes(API_FNS, async () => (await import('./core/api/openapi.json', { with: { type: 'json' } })).default)],
  ['/api/public/pay', publicPayRoutes],
  ['/api/telegram', telegramRoutes],
  ['/api/club-app', clubAppRoutes],
];

/** Постоянные подключения установленных приложений (http/sockets.ts) */
const SOCKETS: SocketMounts = [['/api/club-app/live', clubAppSocket]];

/**
 * Сервер сайта на Fastify (шаг 2 перехода, docs/STACK_REVIEW.md, раздел 7).
 *
 * Fastify принимает каждый запрос: даёт ему номер (заголовок ответа X-Request-Id) и пишет строку журнала
 * pino — метод, путь, ответ, время, клуб и сотрудник. Адреса API — родные маршруты (NATIVE_ROUTES, http/native.ts).
 * Остальное — экраны сайта, SPA-переход и «не найдено» — http/fallback.ts: тот же порядок и те же библиотеки,
 * что были внутри Express (body-parser, serve-static, send), на исходных объектах запроса и ответа Node.js.
 */

declare module 'node:http' {
  interface IncomingMessage {
    /** Номер запроса (X-Request-Id) — для журнала, сообщений о сбоях и ответа 500 */
    reqId?: string;
  }
}

/** Номер от прокси (Render — `rndr-id`) берём, если он безопасного вида: по нему запрос находится и в журнале Render */
const SAFE_ID = /^[A-Za-z0-9._-]{6,64}$/;
function requestId(headers: Record<string, string | string[] | undefined>): string {
  for (const name of ['x-request-id', 'rndr-id']) {
    const v = headers[name];
    if (typeof v === 'string' && SAFE_ID.test(v)) return v;
  }
  return randomUUID();
}

export function createServer(opts: { log?: boolean; serverFns?: AnyRouter } = {}): FastifyInstance {
  const fallback = createFallback();
  const server = Fastify({
    logger: opts.log ? { level: process.env.LOG_LEVEL ?? 'info', base: null } : false,
    genReqId: (req) => requestId(req.headers),
    // Свои строки журнала (ниже) вместо двух стандартных на запрос
    logController: new LogController({ disableRequestLogging: true }),
    // Адрес, который не разобрал Fastify (битый %), — в общий обработчик (экраны и «не найдено»), как было у Express
    frameworkErrors: (_error, request, reply) => {
      reply.hijack();
      fallback(request.raw, reply.raw);
    },
    // Как было у Node.js по умолчанию: запрос, не дошедший за 5 минут, обрывается
    requestTimeout: 300_000,
    // Как у Express: «/адрес/» и «/адрес» — один адрес; строка запроса разбирается тем же qs и с теми же настройками,
    // что у Express 4 («a[b]=1» — объект, «a[]=1» — массив), — касается только родных маршрутов.
    // Регистр букв в адресе, как у Express, не важен («/API/Users» — тот же адрес; значения параметров не меняются)
    routerOptions: { ignoreTrailingSlash: true, caseSensitive: false, querystringParser: (str: string) => qs.parse(str, { allowPrototypes: true }) },
    // Как у Express (trust proxy 1): IP клиента — из заголовка прокси Render; нужен ограничению частоты
    trustProxy: (_addr: string, hop: number) => hop < 1,
  });

  server.addHook('onRequest', (request, reply, done) => {
    const raw = request.raw;
    raw.reqId = request.id;
    reply.raw.setHeader('X-Request-Id', request.id);
    const path = (raw.url ?? '/').split('?')[0].slice(0, 300);
    // Журнал и замеры — только запросы API (без проверки «жив ли сервис» и бесконечного потока живых данных);
    // строка запроса не пишется: в ней бывают ключи ссылок
    if (path.startsWith('/api/') && !path.startsWith('/api/health') && !path.startsWith('/api/live')) {
      const started = performance.now();
      reply.raw.once('close', () => {
        const res = reply.raw;
        const status = res.writableFinished ? res.statusCode : 499;
        const ms = performance.now() - started;
        recordRequest(callKey(raw.method ?? 'GET', path), ms, status);
        if (!opts.log) return;
        const user = (raw as { user?: AuthUser }).user;
        const line = { method: raw.method, path, status, ms: Math.round(ms), businessId: user?.businessId, userId: user?.id };
        // Медленный ответ — предупреждением: его видно в журнале Render среди тысяч обычных строк
        if (ms >= SLOW_REQUEST_MS) request.log.warn(line, 'медленный запрос');
        else request.log.info(line, 'запрос');
      });
    }
    done();
  });

  // Всё, что не взял родной маршрут Fastify, — экраны и «не найдено». Тело здесь не читается: его читает обработчик (как express.json)
  const toFallback = (request: FastifyRequest, reply: FastifyReply) => {
    reply.hijack();
    fallback(request.raw, reply.raw);
  };
  server.register(async (rest) => {
    rest.removeAllContentTypeParsers();
    rest.addContentTypeParser('*', (_req, _payload, done) => done(null));
    rest.all('/*', toFallback);
  });
  server.register(nativeApi(NATIVE_ROUTES, { serverFns: opts.serverFns ?? SERVER_FNS }));
  mountSockets(server, SOCKETS);
  // Потоки живых данных не закрываются сами: без этого остановка сервера ждала бы их до таймаута
  server.addHook('preClose', (done) => {
    closeLiveStreams();
    done();
  });
  // Редкий метод, которого нет у Fastify (PROPFIND и т. п.), — туда же
  server.setNotFoundHandler(toFallback);

  return server;
}
