import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { asSystem } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody, parseId } from '../../middleware/errors.js';
import { authRequired, requirePerm } from '../../middleware/auth.js';
import { deviceSchema, pairSchema, policySchema } from './devices.schema.js';
import { claimCode, createDevice, deviceInfo, listDevices, newCode, renameDevice, resolveDevice, revokeDevice, setPolicy } from './devices.service.js';

export const devicesRouter = Router();

/** Подбор кода: 6 цифр — поэтому мало попыток с одного адреса */
const pairLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много попыток. Подождите 15 минут.', code: 'RATE_LIMIT' },
});

/** Планшет вводит код из CRM — без входа сотрудника */
devicesRouter.post(
  '/pair',
  pairLimiter,
  asyncHandler(async (req, res) => {
    const { code } = parseBody(pairSchema, req.body, 'Введите 6 цифр кода');
    res.json(await asSystem(() => claimCode(code, String(req.headers['user-agent'] ?? ''))));
  }),
);

/** Экран входа на кассе: название устройства, бизнес и сотрудники (по ключу устройства) */
devicesRouter.get(
  '/me',
  asyncHandler(async (req, res) => {
    const out = await asSystem(async () => {
      const device = await resolveDevice(String(req.headers['x-device-token'] ?? ''));
      if (!device) throw new HttpError(401, 'Устройство отключено от кассы', 'DEVICE_REVOKED');
      return deviceInfo(device);
    });
    res.json(out);
  }),
);

// Управление устройствами — у того, кто ведёт настройки бизнеса
const manage = [authRequired, requirePerm('settings.manage')];
devicesRouter.get('/', ...manage, asyncHandler(async (_req, res) => res.json(await listDevices())));
devicesRouter.post('/', ...manage, asyncHandler(async (req, res) => res.status(201).json(await createDevice(parseBody(deviceSchema, req.body).name, req.user!))));
devicesRouter.put('/policy', ...manage, asyncHandler(async (req, res) => res.json(await setPolicy(parseBody(policySchema, req.body).devicesOnly, req.user!))));
devicesRouter.put('/:id(\\d+)', ...manage, asyncHandler(async (req, res) => res.json(await renameDevice(parseId(req.params.id), parseBody(deviceSchema, req.body).name, req.user!))));
devicesRouter.post('/:id(\\d+)/code', ...manage, asyncHandler(async (req, res) => res.json(await newCode(parseId(req.params.id), req.user!))));
devicesRouter.post('/:id(\\d+)/revoke', ...manage, asyncHandler(async (req, res) => res.json(await revokeDevice(parseId(req.params.id), req.user!))));
