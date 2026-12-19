import { randomUUID } from 'node:crypto';
import qs from 'qs';
import Fastify, { LogController, type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { createFallback } from './http/fallback.js';
import { healthRoutes } from './http/health.js';
import { registerModules } from './modules.js';
import type { AuthUser } from './middleware/auth.js';
import { nativeApi, type NativeMounts } from './http/native.js';
import type { AnyRouter } from '@orpc/server';
import { SERVER_FNS } from './server-fns.js';
import { suppliersRoutes } from './core/suppliers/index.js';
import { payrollRoutes } from './core/payroll/index.js';
import { membershipsRoutes } from './industries/club/memberships/index.js';
import { tournamentsRoutes } from './industries/club/tournaments/index.js';
import { planRoutes } from './industries/club/plan/index.js';
import { deliveryRoutes } from './industries/delivery/index.js';
import { auditRoutes } from './core/audit/index.js';
import { trustRoutes } from './core/trust/index.js';
import { expensesRoutes } from './core/expenses/index.js';
import { searchRoutes } from './core/search/index.js';
import { announcementsRoutes } from './core/announcements/index.js';
import { groupsRoutes } from './core/groups/index.js';
import { loyaltyRoutes } from './core/loyalty/index.js';
import { numberingRoutes } from './core/numbering/index.js';
import { schoolRoutes } from './industries/school/index.js';
import { hotelRoutes } from './industries/hotel/index.js';
import { shopRoutes } from './industries/shop/index.js';
import { platformRoutes } from './core/platform/index.js';
import { salonRoutes } from './industries/salon/index.js';
import { cafeRoutes, publicMenuRoutes } from './industries/cafe/index.js';
import { usersRoutes } from './core/users/index.js';
import { customersRoutes } from './core/customers/index.js';
import { reportsRoutes, summaryRoutes } from './core/reports/index.js';
import { devicesRoutes } from './core/devices/index.js';
import { billingRoutes, platformBillingRoutes } from './core/billing/index.js';
import { authRoutes } from './core/auth/index.js';
import { signupRoutes } from './core/signup/index.js';
import { accountRoutes } from './core/account/index.js';
import { filesRoutes } from './core/files/index.js';
import { documentsRoutes } from './core/documents/index.js';
import { settingsRoutes } from './core/settings/index.js';
import { debtsRoutes } from './core/debts/index.js';
import { fiscalRoutes, integrationsRoutes, onlinePaymentsRoutes, publicPayRoutes } from './core/payments/index.js';
import { telegramRoutes } from './core/telegram/index.js';
import { clubAppRoutes, pcHallRoutes } from './industries/pchall/index.js';
import { expertiseRoutes } from './industries/expertise/index.js';
import { stationsRoutes } from './industries/club/stations/index.js';
import { bookingsRoutes } from './industries/club/bookings/index.js';
import { sessionsRoutes } from './industries/club/sessions/index.js';
import { productsRoutes } from './core/products/index.js';
import { shiftsRoutes } from './core/shifts/index.js';
import { salesRoutes } from './core/sales/index.js';
import { closeLiveStreams, liveRoutes } from './core/live/index.js';

// Части модулей отраслей — к ядру до первого запроса (и до фоновых задач index.ts)
registerModules();

/** Все адреса API — родные маршруты Fastify (http/native.ts); Express больше нет */
export const NATIVE_ROUTES: NativeMounts = [
  ['/api/health', healthRoutes],
  ['/api/live', liveRoutes],
  ['/api/audit', auditRoutes],
  ['/api/trust', trustRoutes],
  ['/api/expenses', expensesRoutes],
  ['/api/search', searchRoutes],
  ['/api/announcements', announcementsRoutes],
  ['/api/groups', groupsRoutes],
  ['/api/loyalty', loyaltyRoutes],
  ['/api/numbering', numberingRoutes],
  ['/api/suppliers', suppliersRoutes],
  ['/api/payroll', payrollRoutes],
  ['/api/memberships', membershipsRoutes],
  ['/api/tournaments', tournamentsRoutes],
  ['/api/plan', planRoutes],
  ['/api/delivery', deliveryRoutes],
  ['/api/school', schoolRoutes],
  ['/api/hotel', hotelRoutes],
  ['/api/shop', shopRoutes],
  ['/api/platform', platformRoutes],
  ['/api/salon', salonRoutes],
  ['/api/cafe', cafeRoutes],
  ['/api/public/menu', publicMenuRoutes],
  ['/api/users', usersRoutes],
  ['/api/customers', customersRoutes],
  ['/api/reports', reportsRoutes],
  ['/api/summary', summaryRoutes],
  ['/api/devices', devicesRoutes],
  ['/api/billing', billingRoutes],
  ['/api/platform/billing', platformBillingRoutes],
  ['/api/auth', authRoutes],
  ['/api/signup', signupRoutes],
  ['/api/account', accountRoutes],
  ['/api/files', filesRoutes],
  ['/api/documents', documentsRoutes],
  ['/api/settings', settingsRoutes],
  ['/api/debts', debtsRoutes],
  ['/api/public/pay', publicPayRoutes],
  ['/api/integrations', integrationsRoutes],
  ['/api/online-payments', onlinePaymentsRoutes],
  ['/api/fiscal', fiscalRoutes],
  ['/api/telegram', telegramRoutes],
  ['/api/pc-hall', pcHallRoutes],
  ['/api/club-app', clubAppRoutes],
  ['/api/expertise', expertiseRoutes],
  ['/api/stations', stationsRoutes],
  ['/api/bookings', bookingsRoutes],
  ['/api/sessions', sessionsRoutes],
  ['/api/products', productsRoutes],
  ['/api/shifts', shiftsRoutes],
  ['/api/sales', salesRoutes],
];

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
    // Журнал — только запросы API (без проверки «жив ли сервис»); строка запроса не пишется: в ней бывают ключи ссылок
    if (opts.log && path.startsWith('/api/') && !path.startsWith('/api/health')) {
      const started = performance.now();
      reply.raw.once('close', () => {
        const res = reply.raw;
        const user = (raw as { user?: AuthUser }).user;
        request.log.info(
          {
            method: raw.method,
            path,
            status: res.writableFinished ? res.statusCode : 499,
            ms: Math.round(performance.now() - started),
            businessId: user?.businessId,
            userId: user?.id,
          },
          'запрос',
        );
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
  // Потоки живых данных не закрываются сами: без этого остановка сервера ждала бы их до таймаута
  server.addHook('preClose', (done) => {
    closeLiveStreams();
    done();
  });
  // Редкий метод, которого нет у Fastify (PROPFIND и т. п.), — туда же
  server.setNotFoundHandler(toFallback);

  return server;
}
