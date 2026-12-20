import type { NativeRoutes } from '../../http/native.js';
import { rateLimit } from '../../http/rate-limit.js';
import { asSystem } from '../../db/pool.js';
import { HttpError, parseBody } from '../../middleware/errors.js';
import { pairSchema } from './devices.schema.js';
import { claimCode, deviceInfo, resolveDevice } from './devices.service.js';

/** Подбор кода: 6 цифр — поэтому мало попыток с одного адреса */
const pairLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  message: { error: 'Слишком много попыток. Подождите 15 минут.', code: 'RATE_LIMIT' },
});

/**
 * Устройства кассы (планшеты по коду): адреса, которые зовёт само устройство — подключение по коду и экран входа.
 * Управление устройствами — серверные функции `devices.server.ts`. Родные маршруты Fastify.
 */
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
};
