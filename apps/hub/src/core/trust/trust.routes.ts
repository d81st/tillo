import type { NativeRoutes } from '../../http/native.js';
import { parseBody, parseId } from '../../middleware/errors.js';
import { trustAdjustSchema, trustConfigSchema } from './trust.schema.js';
import { adjustTrust, customerTrust, trustOverview, saveTrustSettings, trustSettings } from './trust.service.js';

/**
 * Баллы доверия — часть модуля «Долги»: настройки ведёт владелец и администратор, поправку ставит тот, кто ведёт долги.
 * Родные маршруты Fastify.
 */
export const trustRoutes: NativeRoutes = (r) => {
  const debts = { module: 'debts' } as const;
  const id = (req: { params: unknown }) => parseId((req.params as { id: string }).id);
  r.get('/settings', { ...debts, perms: ['settings.manage', 'reports.view'] }, async (req) => trustSettings(req.user!));
  r.put('/settings', { ...debts, perms: ['settings.manage'] }, async (req) => saveTrustSettings(parseBody(trustConfigSchema, req.body), req.user!));
  r.get('/overview', { ...debts, perms: ['debts.manage', 'reports.view', 'settings.manage'] }, async (req) => trustOverview(req.user!));
  r.get('/customers/:id(^\\d+$)', { ...debts, perms: ['debts.manage', 'reports.view', 'settings.manage'] }, async (req) => customerTrust(id(req), req.user!));
  r.post('/customers/:id(^\\d+$)/adjust', { ...debts, perms: ['debts.manage'] }, async (req) =>
    adjustTrust(id(req), parseBody(trustAdjustSchema, req.body), req.user!),
  );
};
