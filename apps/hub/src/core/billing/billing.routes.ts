import type { FastifyRequest } from 'fastify';
import type { NativeRoutes } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { isManager, superadminOnly } from '../../middleware/auth.js';
import { accessSchema, modulePricesSchema, paymentSchema, planSchema, platformSettingsSchema } from './billing.schema.js';
import { businessPayments, businessQuote, mySubscription, platformBilling, recordPayment, removePlan, saveModulePrices, savePlan, savePlatformSettings, setAccess } from './billing.service.js';

const p = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/** Подписка своего бизнеса: состояние, тарифы, как оплатить. Родные маршруты Fastify. */
export const billingRoutes: NativeRoutes = (r) => {
  r.get('/', {}, async (req) => {
    if (!isManager(req.user)) throw new HttpError(403, 'Подписку смотрит владелец или администратор', 'FORBIDDEN');
    return mySubscription(req.user!);
  });
};

/**
 * Администратор системы: настройки регистрации, тарифы, оплаты и доступ бизнесов.
 * Как и остальная платформа — без данных бизнеса: только срок и сумма оплаты подписки.
 */
export const platformBillingRoutes: NativeRoutes = (r) => {
  const sa = { guard: superadminOnly };
  r.get('/', sa, async () => platformBilling());
  r.put('/settings', sa, async (req) => savePlatformSettings(parseBody(platformSettingsSchema, req.body)));
  r.put('/prices', sa, async (req) => saveModulePrices(parseBody(modulePricesSchema, req.body)));
  r.get('/businesses/:id(^\\d+$)/quote', sa, async (req) => businessQuote(p(req)));
  r.post('/plans', sa, async (req, reply) => {
    const plan = parseBody(planSchema, req.body);
    const out = await savePlan(null, plan);
    reply.code(201);
    return out;
  });
  r.put('/plans/:id(^\\d+$)', sa, async (req) => savePlan(p(req), parseBody(planSchema, req.body)));
  r.delete('/plans/:id(^\\d+$)', sa, async (req) => removePlan(p(req)));
  r.get('/businesses/:id(^\\d+$)/payments', sa, async (req) => businessPayments(p(req)));
  r.post('/businesses/:id(^\\d+$)/payments', sa, async (req, reply) => {
    const id = p(req);
    const out = await recordPayment(id, parseBody(paymentSchema, req.body), req.user!.id);
    reply.code(201);
    return out;
  });
  r.put('/businesses/:id(^\\d+$)/access', sa, async (req) => setAccess(p(req), parseBody(accessSchema, req.body, 'Укажите, что изменить'), req.user!.id));
};
