import type { NativeRoutes } from '../../http/native.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { createBusinessSchema, renameBusinessSchema, businessStatusSchema } from './platform.schema.js';
import { alertsEnabled, sendTestAlert } from '../alerts/index.js';
import { telegramEnabled } from '../telegram/index.js';
import { listBusinesses, createBusiness, renameBusiness, setBusinessStatus, resetOwnerPassword, securityOverview } from './platform.service.js';

function superadminOnly(user: AuthUser) {
  if (user.role !== 'superadmin') throw new HttpError(403, 'Только для администратора системы', 'FORBIDDEN');
}

const id = (p: unknown) => parseId((p as { id: string }).id);

/**
 * Администратор системы: регистрирует клубы, блокирует их и сбрасывает пароль владельца.
 * Видит только сведения о клубе (название, владелец, статус, число сотрудников) —
 * ни клиентов, ни денег, ни отчётов. Каждое его действие пишется в аудит клуба. Родные маршруты Fastify.
 */
export const platformRoutes: NativeRoutes = (r) => {
  const sa = { guard: superadminOnly };
  /** Сообщения о сбоях: настроены ли (бот и группа) и пробное сообщение в группу */
  r.get('/alerts', sa, async () => ({ enabled: alertsEnabled() && telegramEnabled(), bot: telegramEnabled(), group: alertsEnabled() }));
  r.post('/alerts/test', sa, async () => sendTestAlert());
  r.get('/businesses', sa, async () => listBusinesses());
  r.post('/businesses', sa, async (req, reply) => {
    const b = parseBody(createBusinessSchema, req.body);
    reply.code(201);
    return createBusiness(b, req.user!.id);
  });
  r.put('/businesses/:id(^\\d+$)', sa, async (req) => {
    const businessId = id(req.params);
    return renameBusiness(businessId, parseBody(renameBusinessSchema, req.body), req.user!.id);
  });
  r.post('/businesses/:id(^\\d+$)/block', sa, async (req) => {
    const businessId = id(req.params);
    const { reason } = parseBody(businessStatusSchema, req.body);
    return setBusinessStatus(businessId, 'blocked', reason, req.user!.id);
  });
  r.post('/businesses/:id(^\\d+$)/unblock', sa, async (req) => {
    const businessId = id(req.params);
    const { reason } = parseBody(businessStatusSchema, req.body);
    return setBusinessStatus(businessId, 'active', reason, req.user!.id);
  });
  r.post('/businesses/:id(^\\d+$)/reset-owner-password', sa, async (req) => resetOwnerPassword(id(req.params), req.user!.id));
  r.get('/security', sa, async () => securityOverview());
};
