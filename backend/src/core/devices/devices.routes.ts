import type { FastifyRequest } from 'fastify';
import type { NativeRoutes } from '../../http/native.js';
import { rateLimit } from '../../http/rate-limit.js';
import { asSystem } from '../../db/pool.js';
import { HttpError, parseBody, parseId } from '../../middleware/errors.js';
import { deviceSchema, pairSchema, policySchema } from './devices.schema.js';
import { claimCode, createDevice, deviceInfo, listDevices, newCode, renameDevice, resolveDevice, revokeDevice, setPolicy } from './devices.service.js';

const p = (req: FastifyRequest) => parseId((req.params as Record<string, string>).id);

/** Подбор кода: 6 цифр — поэтому мало попыток с одного адреса */
const pairLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  message: { error: 'Слишком много попыток. Подождите 15 минут.', code: 'RATE_LIMIT' },
});

/** Устройства кассы (планшеты по коду). Родные маршруты Fastify. */
export const devicesRoutes: NativeRoutes = (r) => {
  /** Планшет вводит код из CRM — без входа сотрудника */
  r.post('/pair', { open: true, rateLimit: pairLimiter }, async (req) => {
    const { code } = parseBody(pairSchema, req.body, 'Введите 6 цифр кода');
    return asSystem(() => claimCode(code, String(req.headers['user-agent'] ?? '')));
  });

  /** Экран входа на кассе: название устройства, бизнес и сотрудники (по ключу устройства) */
  r.get('/me', { open: true }, async (req) =>
    asSystem(async () => {
      const device = await resolveDevice(String(req.headers['x-device-token'] ?? ''));
      if (!device) throw new HttpError(401, 'Устройство отключено от кассы', 'DEVICE_REVOKED');
      return deviceInfo(device);
    }),
  );

  // Управление устройствами — у того, кто ведёт настройки бизнеса
  const manage = { perms: ['settings.manage' as const] };
  r.get('/', manage, async () => listDevices());
  r.post('/', manage, async (req, reply) => {
    const name = parseBody(deviceSchema, req.body).name;
    const out = await createDevice(name, req.user!);
    reply.code(201);
    return out;
  });
  r.put('/policy', manage, async (req) => setPolicy(parseBody(policySchema, req.body).devicesOnly, req.user!));
  r.put('/:id(^\\d+$)', manage, async (req) => renameDevice(p(req), parseBody(deviceSchema, req.body).name, req.user!));
  r.post('/:id(^\\d+$)/code', manage, async (req) => newCode(p(req), req.user!));
  r.post('/:id(^\\d+$)/revoke', manage, async (req) => revokeDevice(p(req), req.user!));
};
