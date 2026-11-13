import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { adjustSchema, loyaltySettingsSchema } from './loyalty.schema.js';
import { adjustCustomer, customerLoyalty, loyaltySettings, saveLoyaltySettings } from './loyalty.service.js';
import { loyaltyConfig } from '../../core/loyalty.js';
import { pool } from '../../db/pool.js';

/**
 * Программа лояльности: настройки — у владельца и администратора; баланс клиента видят все,
 * кто принимает оплату; ручная поправка — тот, кто ведёт настройки (подарок, ошибка кассира).
 */
export const loyaltyRouter = Router();
loyaltyRouter.use(authRequired);

/** Включена ли программа — окну оплаты, чтобы показать «Бонусы клиента» */
loyaltyRouter.get('/status', asyncHandler(async (_req, res) => res.json(await loyaltyConfig(pool))));
loyaltyRouter.get('/settings', requirePerm('settings.manage', 'reports.view'), asyncHandler(async (_req, res) => res.json(await loyaltySettings())));
loyaltyRouter.put('/settings', requirePerm('settings.manage'), asyncHandler(async (req, res) => res.json(await saveLoyaltySettings(parseBody(loyaltySettingsSchema, req.body), req.user!))));
loyaltyRouter.get(
  '/customers/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const base = Number(req.query.base);
    res.json(await customerLoyalty(parseId(req.params.id), Number.isFinite(base) && base >= 0 && req.query.base !== undefined ? Math.floor(base) : null));
  }),
);
loyaltyRouter.post(
  '/customers/:id(\\d+)/adjust',
  requirePerm('settings.manage'),
  asyncHandler(async (req, res) => res.json(await adjustCustomer(parseId(req.params.id), parseBody(adjustSchema, req.body), req.user!))),
);
