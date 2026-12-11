import { Router } from 'express';
import { asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, superadminOnly } from '../../middleware/auth.js';
import { createBusinessSchema, renameBusinessSchema, businessStatusSchema } from './platform.schema.js';
import { alertsEnabled, sendTestAlert } from '../alerts/index.js';
import { telegramEnabled } from '../telegram/index.js';
import { listBusinesses, createBusiness, renameBusiness, setBusinessStatus, resetOwnerPassword, securityOverview } from './platform.service.js';

/**
 * Администратор системы: регистрирует клубы, блокирует их и сбрасывает пароль владельца.
 * Видит только сведения о клубе (название, владелец, статус, число сотрудников) —
 * ни клиентов, ни денег, ни отчётов. Каждое его действие пишется в аудит клуба.
 */
export const platformRouter = Router();

platformRouter.use(authRequired, superadminOnly);

/** Сообщения о сбоях: настроены ли (бот и группа) и пробное сообщение в группу */
platformRouter.get('/alerts', (_req, res) => {
  res.json({ enabled: alertsEnabled() && telegramEnabled(), bot: telegramEnabled(), group: alertsEnabled() });
});
platformRouter.post(
  '/alerts/test',
  asyncHandler(async (_req, res) => {
    res.json(await sendTestAlert());
  }),
);

platformRouter.get(
  '/businesses',
  asyncHandler(async (_req, res) => {
    res.json(await listBusinesses());
  }),
);

platformRouter.post(
  '/businesses',
  asyncHandler(async (req, res) => {
    const b = parseBody(createBusinessSchema, req.body);
    res.status(201).json(await createBusiness(b, req.user!.id));
  }),
);

platformRouter.put(
  '/businesses/:id(\\d+)',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const b = parseBody(renameBusinessSchema, req.body);
    res.json(await renameBusiness(id, b, req.user!.id));
  }),
);

platformRouter.post(
  '/businesses/:id(\\d+)/block',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { reason } = parseBody(businessStatusSchema, req.body ?? {});
    res.json(await setBusinessStatus(id, 'blocked', reason, req.user!.id));
  }),
);

platformRouter.post(
  '/businesses/:id(\\d+)/unblock',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    const { reason } = parseBody(businessStatusSchema, req.body ?? {});
    res.json(await setBusinessStatus(id, 'active', reason, req.user!.id));
  }),
);

platformRouter.post(
  '/businesses/:id(\\d+)/reset-owner-password',
  asyncHandler(async (req, res) => {
    const id = parseId(req.params.id);
    res.json(await resetOwnerPassword(id, req.user!.id));
  }),
);

platformRouter.get(
  '/security',
  asyncHandler(async (_req, res) => {
    res.json(await securityOverview());
  }),
);
