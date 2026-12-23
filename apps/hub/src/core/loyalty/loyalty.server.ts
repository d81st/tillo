import { z } from 'zod';
import { fn } from '../../http/rpc.js';
import { pool } from '../../db/pool.js';
import { loyaltyConfig } from '../lib/loyalty.js';
import { isoDates } from '../lib/iso.js';
import { adjustSchema, loyaltySettingsSchema } from './loyalty.schema.js';
import { adjustCustomer, customerLoyalty, loyaltySettings, saveLoyaltySettings } from './loyalty.service.js';

const id = z.number().int().positive();
const settingsManage = fn.meta({ perms: ['settings.manage'], live: ['loyalty'] });

/**
 * Программа лояльности (rpc.loyalty.*): настройки — у владельца и администратора; баланс клиента видят все, кто
 * принимает оплату; ручная поправка — тот, кто ведёт настройки (подарок, ошибка кассира).
 */
export const loyaltyFns = {
  /** Включена ли программа — окну оплаты, чтобы показать «Бонусы клиента» */
  status: fn.route({ method: 'GET' }).handler(() => loyaltyConfig(pool)),
  /** Правила бонусных баллов */
  settings: fn
    .meta({ perms: ['settings.manage', 'reports.view'] })
    .route({ method: 'GET' })
    .handler(() => loyaltySettings()),
  /** Сохранить правила бонусных баллов */
  saveSettings: settingsManage.input(loyaltySettingsSchema).handler(({ input, context }) => saveLoyaltySettings(input, context.user)),
  /** Баланс клиента; base — сумма счёта, чтобы сервер посчитал, сколько можно списать */
  customer: fn
    .route({ method: 'GET' })
    .input(z.object({ id, base: z.number().int().min(0).optional() }))
    .handler(async ({ input }) => isoDates(await customerLoyalty(input.id, input.base ?? null))),
  /** Начислить или списать баллы вручную, с причиной */
  adjust: settingsManage.input(adjustSchema.extend({ id })).handler(async ({ input: { id: customerId, ...d }, context }) => isoDates(await adjustCustomer(customerId, d, context.user))),
};
