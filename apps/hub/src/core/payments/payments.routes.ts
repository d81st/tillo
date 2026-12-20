import { parse as parseQuery } from 'node:querystring';
import type { FastifyRequest } from 'fastify';
import type { NativeRoutes } from '../../http/native.js';
import { rateLimit } from '../../http/rate-limit.js';
import { handleNotification, testPaymentAction, testPaymentPage } from './payments.online.service.js';

const param = (req: FastifyRequest, name: string) => (req.params as Record<string, string>)[name];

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
