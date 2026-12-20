import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { HttpError } from '../../middleware/errors.js';
import { isManager, superadminOnly } from '../../middleware/auth.js';
import { isoDates } from '../lib/iso.js';
import { businessIdSchema, modulePricesSchema, planIdSchema, platformSettingsSchema, recordPaymentSchema, savePlanSchema, setAccessSchema } from './billing.schema.js';
import { businessPayments, businessQuote, mySubscription, platformBilling, recordPayment, removePlan, saveModulePrices, savePlan, savePlatformSettings, setAccess } from './billing.service.js';

const none = z.object({}).optional();

/** Подписка своего бизнеса (rpc.billing.*): состояние, тарифы, как оплатить */
export const billingFns = {
  mine: fn
    .meta({
      guard: (u) => {
        if (!isManager(u)) throw new HttpError(403, 'Подписку смотрит владелец или администратор', 'FORBIDDEN');
      },
    })
    .route({ method: 'GET' })
    .input(none)
    .handler(async ({ context }) => isoDates(await mySubscription(context.user))),
};

const sa = fn.meta({ guard: superadminOnly });
const read = sa.route({ method: 'GET' });

/**
 * Администратор системы (rpc.platform.billing.*): настройки регистрации, тарифы, оплаты и доступ бизнесов.
 * Как и остальная платформа — без данных бизнеса: только срок и сумма оплаты подписки.
 */
export const platformBillingFns = {
  get: read.input(none).handler(() => platformBilling()),
  saveSettings: sa.input(platformSettingsSchema).handler(({ input }) => savePlatformSettings(input)),
  savePrices: sa.input(modulePricesSchema).handler(({ input }) => saveModulePrices(input)),
  quote: read.input(businessIdSchema).handler(({ input }) => businessQuote(input.businessId)),
  savePlan: sa.input(savePlanSchema).handler(({ input: { id, ...plan } }) => savePlan(id ?? null, plan)),
  removePlan: sa.input(planIdSchema).handler(({ input }) => removePlan(input.id)),
  payments: read.input(businessIdSchema).handler(async ({ input }) => isoDates(await businessPayments(input.businessId))),
  recordPayment: sa
    .input(recordPaymentSchema)
    .handler(async ({ input: { businessId, ...payment }, context }) => isoDates(await recordPayment(businessId, payment, context.user.id))),
  setAccess: sa
    .meta({ invalid: 'Укажите, что изменить' })
    .input(setAccessSchema)
    .handler(({ input: { businessId, ...access }, context }) => setAccess(businessId, access, context.user.id)),
};
