import { Router } from 'express';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, isManager, superadminOnly } from '../../middleware/auth.js';
import { accessSchema, modulePricesSchema, paymentSchema, planSchema, platformSettingsSchema } from './billing.schema.js';
import { businessPayments, businessQuote, mySubscription, platformBilling, recordPayment, removePlan, saveModulePrices, savePlan, savePlatformSettings, setAccess } from './billing.service.js';

/** Подписка своего бизнеса: состояние, тарифы, как оплатить */
export const billingRouter = Router();
billingRouter.use(authRequired);

billingRouter.get(
  '/',
  asyncHandler(async (req, res) => {
    if (!isManager(req.user)) throw new HttpError(403, 'Подписку смотрит владелец или администратор', 'FORBIDDEN');
    res.json(await mySubscription(req.user!));
  }),
);

/**
 * Администратор системы: настройки регистрации, тарифы, оплаты и доступ бизнесов.
 * Как и остальная платформа — без данных бизнеса: только срок и сумма оплаты подписки.
 */
export const platformBillingRouter = Router();
platformBillingRouter.use(authRequired, superadminOnly);

platformBillingRouter.get('/', asyncHandler(async (_req, res) => res.json(await platformBilling())));
platformBillingRouter.put('/settings', asyncHandler(async (req, res) => res.json(await savePlatformSettings(parseBody(platformSettingsSchema, req.body)))));
platformBillingRouter.put('/prices', asyncHandler(async (req, res) => res.json(await saveModulePrices(parseBody(modulePricesSchema, req.body)))));
platformBillingRouter.get('/businesses/:id(\\d+)/quote', asyncHandler(async (req, res) => res.json(await businessQuote(parseId(req.params.id)))));
platformBillingRouter.post('/plans', asyncHandler(async (req, res) => res.status(201).json(await savePlan(null, parseBody(planSchema, req.body)))));
platformBillingRouter.put('/plans/:id(\\d+)', asyncHandler(async (req, res) => res.json(await savePlan(parseId(req.params.id), parseBody(planSchema, req.body)))));
platformBillingRouter.delete('/plans/:id(\\d+)', asyncHandler(async (req, res) => res.json(await removePlan(parseId(req.params.id)))));
platformBillingRouter.get('/businesses/:id(\\d+)/payments', asyncHandler(async (req, res) => res.json(await businessPayments(parseId(req.params.id)))));
platformBillingRouter.post(
  '/businesses/:id(\\d+)/payments',
  asyncHandler(async (req, res) => res.status(201).json(await recordPayment(parseId(req.params.id), parseBody(paymentSchema, req.body), req.user!.id))),
);
platformBillingRouter.put(
  '/businesses/:id(\\d+)/access',
  asyncHandler(async (req, res) => res.json(await setAccess(parseId(req.params.id), parseBody(accessSchema, req.body, 'Укажите, что изменить'), req.user!.id))),
);
