import { parse as parseQuery } from 'node:querystring';
import type { FastifyRequest } from 'fastify';
import type { NativeRoutes } from '../../http/native.js';
import { rateLimit } from '../../http/rate-limit.js';
import { requestOrigin } from '../../http/request.js';
import { config } from '../../config.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { MONEY_PERMS } from '../../middleware/auth.js';
import { createOnlineSchema, fiscalListSchema, integrationKindSchema, integrationSaveSchema, onlineListSchema } from './payments.schema.js';
import { getIntegrations, removeIntegration, saveIntegration } from './payments.integrations.service.js';
import {
  cancelOnlinePayment,
  createOnlinePayment,
  getOnlinePayment,
  handleNotification,
  listOnlinePayments,
  onlineConfig,
  testPaymentAction,
  testPaymentPage,
} from './payments.online.service.js';
import { fiscalSummary, listReceipts, retryReceipt } from './payments.fiscal.service.js';

/** Внешний адрес сервера: для ссылки оплаты и адреса уведомлений провайдера */
function origin(req: FastifyRequest): string {
  return config.publicUrl.replace(/\/$/, '') || requestOrigin(req);
}

const param = (req: FastifyRequest, name: string) => (req.params as Record<string, string>)[name];
const id = (req: FastifyRequest) => parseId(param(req, 'id'));

/** Подключения провайдеров: ключи мерчанта и кассы — только владелец и администратор. Родные маршруты Fastify. */
export const integrationsRoutes: NativeRoutes = (r) => {
  const manage = { perms: ['settings.manage' as const] };
  r.get('/', manage, async (req) => getIntegrations(origin(req)));
  r.put('/:kind', manage, async (req) => {
    const kind = parseBody(integrationKindSchema, param(req, 'kind'), 'Неизвестное подключение');
    return saveIntegration(kind, parseBody(integrationSaveSchema, req.body), req.user!, origin(req));
  });
  r.delete('/:kind', manage, async (req) => removeIntegration(parseBody(integrationKindSchema, param(req, 'kind'), 'Неизвестное подключение'), req.user!));
};

/** Онлайн-оплата по QR: заявку создаёт и ждёт тот, кто принимает оплату. Родные маршруты Fastify. */
export const onlinePaymentsRoutes: NativeRoutes = (r) => {
  /** Выставить и смотреть онлайн-оплаты — тем, кто принимает деньги (официант, мастер, повар без права оплаты — нет) */
  const takesMoney = { perms: [...MONEY_PERMS] };
  r.get('/config', {}, async () => onlineConfig());
  r.get('/', takesMoney, async (req) => listOnlinePayments(parseBody(onlineListSchema, req.query).state));
  r.post('/', takesMoney, async (req, reply) => {
    const b = parseBody(createOnlineSchema, req.body);
    const out = await createOnlinePayment(b, req.user!, origin(req));
    reply.code(201);
    return out;
  });
  r.get('/:id(^\\d+$)', takesMoney, async (req) => getOnlinePayment(id(req)));
  r.post('/:id(^\\d+$)/cancel', takesMoney, async (req) => cancelOnlinePayment(id(req), req.user!));
};

/** Фискальные чеки: очередь и повтор. Родные маршруты Fastify. */
export const fiscalRoutes: NativeRoutes = (r) => {
  const see = { perms: ['settings.manage' as const, 'reports.view' as const] };
  r.get('/receipts', see, async (req) => listReceipts(parseBody(fiscalListSchema, req.query).status));
  r.get('/summary', see, async () => fiscalSummary());
  // Повтор — только тот, кто ведёт настройки
  r.post('/receipts/:id(^\\d+$)/retry', { perms: ['settings.manage'] }, async (req) => retryReceipt(id(req)));
};

// Без входа и без лимита пачка запросов занимает системные соединения (их пять) и пульт ждёт.
const limited = (limit: number) => rateLimit({ windowMs: 60_000, limit, message: { error: 'Слишком много запросов', code: 'RATE_LIMIT' } });
// Тестовую страницу открывает гость: 60 в минуту с одного адреса ему с запасом
const testPageLimiter = limited(60);
// Уведомления Payme и Click идут с нескольких их серверов сразу за все бизнесы платформы (на одну оплату 3–4
// запроса). Отказ провайдеру может отменить настоящий платёж гостя, поэтому порог высокий — он только от потока
const hookLimiter = limited(1200);

/**
 * Форма Click — как express.urlencoded({ extended: false, limit: '50kb' }): только utf-8, не больше 1000 полей,
 * разбор querystring (те же ошибки и тот же объект без прототипа).
 */
function parseForm(bytes: Buffer, contentType: string): unknown {
  const charset = (/;\s*charset\s*=\s*"?([^";]+)"?/i.exec(contentType)?.[1] ?? 'utf-8').toLowerCase();
  if (charset !== 'utf-8') throw Object.assign(new Error(`unsupported charset "${charset.toUpperCase()}"`), { status: 415, statusCode: 415, charset, type: 'charset.unsupported' });
  let body = bytes.toString('utf8');
  if (body.charCodeAt(0) === 0xfeff) body = body.slice(1);
  if (!body.length) return {};
  let count = 0;
  let index = -1;
  do {
    if (++count > 1000) throw Object.assign(new Error('too many parameters'), { status: 413, statusCode: 413, type: 'parameters.too.many' });
    index = body.indexOf('&', index + 1);
  } while (index !== -1);
  return parseQuery(body, undefined, undefined, { maxKeys: 1000 });
}

const TOKEN40 = '(^[A-Za-z0-9_-]{20,40}$)';

/**
 * Без входа: тестовая страница «банка» (по токену заявки) и уведомления провайдеров
 * (по токену бизнеса в адресе; подпись проверяет описание провайдера его ключами). Родные маршруты Fastify.
 */
export const publicPayRoutes: NativeRoutes = (r) => {
  const page = { open: true, rateLimit: testPageLimiter };
  r.get(`/test/:token${TOKEN40}`, page, async (req) => testPaymentPage(param(req, 'token')));
  r.post(`/test/:token${TOKEN40}/pay`, page, async (req) => testPaymentAction(param(req, 'token'), 'pay'));
  r.post(`/test/:token${TOKEN40}/decline`, page, async (req) => testPaymentAction(param(req, 'token'), 'decline'));
  // Click присылает форму (application/x-www-form-urlencoded), Payme и Uzum — JSON
  r.post(
    '/:provider(^[A-Za-z]{2,20}$)/hook/:token(^[A-Za-z0-9_-]{20,64}$)',
    { open: true, rateLimit: hookLimiter, raw: { type: 'application/x-www-form-urlencoded', limit: 50 * 1024, parse: parseForm } },
    async (req, reply) => {
      const headers: Record<string, string | undefined> = {};
      for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(',') : v;
      const out = await handleNotification(param(req, 'provider'), param(req, 'token'), req.body, headers);
      reply.code(out.status);
      return out.body;
    },
  );
};
