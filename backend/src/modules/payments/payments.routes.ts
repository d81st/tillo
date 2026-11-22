import express, { Router, type Request } from 'express';
import rateLimit from 'express-rate-limit';
import { config } from '../../config.js';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, MONEY_PERMS, requirePerm } from '../../middleware/auth.js';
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
function origin(req: Request): string {
  return config.publicUrl.replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`;
}

/** Подключения провайдеров: ключи мерчанта и кассы — только владелец и администратор */
export const integrationsRouter = Router();
integrationsRouter.use(authRequired, requirePerm('settings.manage'));
integrationsRouter.get('/', asyncHandler(async (req, res) => res.json(await getIntegrations(origin(req)))));
integrationsRouter.put(
  '/:kind',
  asyncHandler(async (req, res) => {
    const kind = parseBody(integrationKindSchema, req.params.kind, 'Неизвестное подключение');
    res.json(await saveIntegration(kind, parseBody(integrationSaveSchema, req.body), req.user!, origin(req)));
  }),
);
integrationsRouter.delete(
  '/:kind',
  asyncHandler(async (req, res) => res.json(await removeIntegration(parseBody(integrationKindSchema, req.params.kind, 'Неизвестное подключение'), req.user!))),
);

/** Онлайн-оплата по QR: заявку создаёт и ждёт тот, кто принимает оплату */
export const onlinePaymentsRouter = Router();
onlinePaymentsRouter.use(authRequired);
/** Выставить и смотреть онлайн-оплаты — тем, кто принимает деньги (официант, мастер, повар без права оплаты — нет) */
const takesMoney = requirePerm(...MONEY_PERMS);
onlinePaymentsRouter.get('/config', asyncHandler(async (_req, res) => res.json(await onlineConfig())));
onlinePaymentsRouter.get('/', takesMoney, asyncHandler(async (req, res) => res.json(await listOnlinePayments(parseBody(onlineListSchema, req.query).state))));
onlinePaymentsRouter.post('/', takesMoney, asyncHandler(async (req, res) => res.status(201).json(await createOnlinePayment(parseBody(createOnlineSchema, req.body), req.user!, origin(req)))));
onlinePaymentsRouter.get('/:id(\\d+)', takesMoney, asyncHandler(async (req, res) => res.json(await getOnlinePayment(parseId(req.params.id)))));
onlinePaymentsRouter.post('/:id(\\d+)/cancel', takesMoney, asyncHandler(async (req, res) => res.json(await cancelOnlinePayment(parseId(req.params.id), req.user!))));

/** Фискальные чеки: очередь и повтор */
export const fiscalRouter = Router();
fiscalRouter.use(authRequired, requirePerm('settings.manage', 'reports.view'));
fiscalRouter.get('/receipts', asyncHandler(async (req, res) => res.json(await listReceipts(parseBody(fiscalListSchema, req.query).status))));
fiscalRouter.get('/summary', asyncHandler(async (_req, res) => res.json(await fiscalSummary())));
fiscalRouter.post('/receipts/:id(\\d+)/retry', requirePerm('settings.manage'), asyncHandler(async (req, res) => res.json(await retryReceipt(parseId(req.params.id)))));

/**
 * Без входа: тестовая страница «банка» (по токену заявки) и уведомления провайдеров
 * (по токену бизнеса в адресе; подпись проверяет описание провайдера его ключами).
 */
export const publicPayRouter = Router();
// Без входа и без лимита пачка запросов занимает системные соединения (их пять) и пульт ждёт.
const limited = (limit: number) =>
  rateLimit({ windowMs: 60_000, limit, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Слишком много запросов', code: 'RATE_LIMIT' } });
// Тестовую страницу открывает гость: 60 в минуту с одного адреса ему с запасом
const testPageLimiter = limited(60);
// Уведомления Payme и Click идут с нескольких их серверов сразу за все бизнесы платформы (на одну оплату 3–4
// запроса). Отказ провайдеру может отменить настоящий платёж гостя, поэтому порог высокий — он только от потока
const hookLimiter = limited(1200);
publicPayRouter.get('/test/:token([A-Za-z0-9_-]{20,40})', testPageLimiter, asyncHandler(async (req, res) => res.json(await testPaymentPage(req.params.token))));
publicPayRouter.post('/test/:token([A-Za-z0-9_-]{20,40})/pay', testPageLimiter, asyncHandler(async (req, res) => res.json(await testPaymentAction(req.params.token, 'pay'))));
publicPayRouter.post('/test/:token([A-Za-z0-9_-]{20,40})/decline', testPageLimiter, asyncHandler(async (req, res) => res.json(await testPaymentAction(req.params.token, 'decline'))));
// Click присылает форму (application/x-www-form-urlencoded), Payme и Uzum — JSON
publicPayRouter.post(
  '/:provider([a-z]{2,20})/hook/:token([A-Za-z0-9_-]{20,64})',
  hookLimiter,
  express.urlencoded({ extended: false, limit: '50kb' }),
  asyncHandler(async (req, res) => {
    const headers: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(req.headers)) headers[k] = Array.isArray(v) ? v.join(',') : v;
    const reply = await handleNotification(req.params.provider, req.params.token, req.body, headers);
    res.status(reply.status).json(reply.body);
  }),
);
