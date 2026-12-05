import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { requireModule } from '../lib/modules.js';
import { trustAdjustSchema, trustConfigSchema } from './trust.schema.js';
import { adjustTrust, customerTrust, trustOverview, saveTrustSettings, trustSettings } from './trust.service.js';

/** Баллы доверия — часть модуля «Долги»: настройки ведёт владелец и администратор, поправку ставит тот, кто ведёт долги */
export const trustRouter = Router();
trustRouter.use(authRequired, requireModule('debts'));
trustRouter.get('/settings', requirePerm('settings.manage', 'reports.view'), asyncHandler(async (req, res) => res.json(await trustSettings(req.user!))));
trustRouter.put('/settings', requirePerm('settings.manage'), asyncHandler(async (req, res) => res.json(await saveTrustSettings(parseBody(trustConfigSchema, req.body), req.user!))));
trustRouter.get('/overview', requirePerm('debts.manage', 'reports.view', 'settings.manage'), asyncHandler(async (req, res) => res.json(await trustOverview(req.user!))));
trustRouter.get('/customers/:id(\\d+)', requirePerm('debts.manage', 'reports.view', 'settings.manage'), asyncHandler(async (req, res) => res.json(await customerTrust(parseId(req.params.id), req.user!))));
trustRouter.post(
  '/customers/:id(\\d+)/adjust',
  requirePerm('debts.manage'),
  asyncHandler(async (req, res) => res.json(await adjustTrust(parseId(req.params.id), parseBody(trustAdjustSchema, req.body), req.user!))),
);
