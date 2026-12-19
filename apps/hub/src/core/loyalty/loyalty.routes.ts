import type { NativeRoutes } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { adjustSchema, loyaltySettingsSchema } from './loyalty.schema.js';
import { adjustCustomer, customerLoyalty, loyaltySettings, saveLoyaltySettings } from './loyalty.service.js';
import { loyaltyConfig } from '../lib/loyalty.js';
import { pool } from '../../db/pool.js';

/**
 * Программа лояльности: настройки — у владельца и администратора; баланс клиента видят все,
 * кто принимает оплату; ручная поправка — тот, кто ведёт настройки (подарок, ошибка кассира). Родные маршруты Fastify.
 */
export const loyaltyRoutes: NativeRoutes = (r) => {
  const id = (p: unknown) => parseId((p as { id: string }).id);
  /** Включена ли программа — окну оплаты, чтобы показать «Бонусы клиента» */
  r.get('/status', {}, async () => loyaltyConfig(pool));
  r.get('/settings', { perms: ['settings.manage', 'reports.view'] }, async () => loyaltySettings());
  r.put('/settings', { perms: ['settings.manage'] }, async (req) => saveLoyaltySettings(parseBody(loyaltySettingsSchema, req.body), req.user!));
  r.get('/customers/:id(^\\d+$)', {}, async (req) => {
    const raw = (req.query as Record<string, unknown>).base;
    const base = Number(raw);
    return customerLoyalty(id(req.params), Number.isFinite(base) && base >= 0 && raw !== undefined ? Math.floor(base) : null);
  });
  r.post('/customers/:id(^\\d+$)/adjust', { perms: ['settings.manage'] }, async (req) => adjustCustomer(id(req.params), parseBody(adjustSchema, req.body), req.user!));
};
