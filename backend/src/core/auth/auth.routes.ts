import type { NativeRoutes } from '../../http/native.js';
import { rateLimit } from '../../http/rate-limit.js';
import { asSystem } from '../../db/pool.js';
import { HttpError, parseBody } from '../../middleware/errors.js';
import { loadAuthUser, signToken } from '../../middleware/auth.js';
import { isManagerRole } from '../lib/account.js';
import { changePasswordSchema, loginSchema, switchSchema } from './auth.schema.js';
import { SessionError, changePassword, claimRefresh, refreshDeviceId, revokeRefresh, switchTarget, userPayload, verifyCredentials } from './auth.service.js';
import { REFRESH_COOKIE, completeLogin, deviceToken, issueRefresh, readCookie, sessionMeta, setRefreshCookie } from './auth.session.js';
import { assertDevicePolicy, deviceById, memberOnDevice, resolveDevice, touchDevice } from '../devices/index.js';

// Лимит попыток входа с одного адреса
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  // Считаем только неудачные попытки: кассиры клуба часто входят с одного IP
  skipSuccessfulRequests: true,
  message: { error: 'Слишком много попыток входа. Подождите 15 минут.', code: 'RATE_LIMIT' },
});

/** Вход и сессия устройства. Родные маршруты Fastify. Клуб на входе ещё не известен: вход и токены — в системном режиме (asSystem) */
export const authRoutes: NativeRoutes = (r) => {
  r.post('/login', { open: true, rateLimit: loginLimiter }, async (req, reply) =>
    asSystem(async () => {
      const { username, password } = parseBody(loginSchema, req.body, 'Введите логин и пароль');
      // Касса клуба: ключ устройства в заголовке. Отключённое устройство — отказ, браузер забудет ключ
      const token = deviceToken(req);
      const device = token ? await resolveDevice(token) : null;
      if (token && !device) throw new HttpError(401, 'Это устройство отключено от кассы — подключите его заново кодом из CRM', 'DEVICE_REVOKED');
      let member = await verifyCredentials(username, password);
      if (device) member = await memberOnDevice(member, device);
      return completeLogin(reply, member, sessionMeta(req), device);
    }),
  );

  // Обновление access-токена по refresh-cookie (с ротацией)
  r.post('/refresh', { open: true }, async (req, reply) =>
    asSystem(async () => {
      const token = readCookie(req, REFRESH_COOKIE);
      if (!token) throw new HttpError(401, 'Сессия истекла, войдите заново', 'NO_REFRESH');
      try {
        const user = await claimRefresh(token);
        // Вход на кассе живёт, пока устройство подключено; без кассы — пока не включено правило «только с касс»
        const device = user.deviceId ? await deviceById(user.deviceId) : null;
        if (user.deviceId && !device) throw new SessionError(401, 'Устройство отключено от кассы', 'DEVICE_REVOKED', true);
        try {
          await assertDevicePolicy(user.id, device);
        } catch (e) {
          if (e instanceof HttpError) throw new SessionError(e.status, e.message, e.code ?? 'DEVICE_REQUIRED', true);
          throw e;
        }
        await issueRefresh(reply, user.id, sessionMeta(req), device?.id ?? null);
        if (device) await touchDevice(device.id, user.id);
        return { token: signToken(user), user: await userPayload(user) };
      } catch (err) {
        if (err instanceof SessionError && err.clearCookie) setRefreshCookie(reply, null);
        throw err;
      }
    }),
  );

  // Переключиться на другой бизнес того же входа: новые токены с записью сотрудника в том бизнесе
  r.post('/switch', {}, async (req, reply) => {
    const { businessId } = parseBody(switchSchema, req.body, 'Выберите бизнес');
    // Переключаются между бизнесами только владелец и администратор
    if (!isManagerRole(req.user!.role)) throw new HttpError(403, 'Переключать бизнесы может владелец или администратор', 'FORBIDDEN');
    return asSystem(async () => {
      const token = readCookie(req, REFRESH_COOKIE);
      // Касса принадлежит одному бизнесу: переключаться на ней некуда
      if (token && (await refreshDeviceId(token))) throw new HttpError(403, 'На кассе работают только в её бизнесе — переключитесь с телефона или компьютера', 'DEVICE_BUSINESS');
      const memberId = await switchTarget(req.user!.accountId, businessId);
      // Старая сессия этого устройства больше не нужна
      if (token) await revokeRefresh(token, 'switch');
      return completeLogin(reply, memberId, sessionMeta(req));
    });
  });

  r.post('/logout', { open: true }, async (req, reply) =>
    asSystem(async () => {
      const token = readCookie(req, REFRESH_COOKIE);
      if (token) await revokeRefresh(token, 'logout');
      setRefreshCookie(reply, null);
      return { ok: true };
    }),
  );

  r.get('/me', {}, async (req) => userPayload(req.user!));

  r.post('/change-password', {}, async (req, reply) => {
    const { currentPassword, newPassword } = parseBody(changePasswordSchema, req.body);
    // У суперадмина клуба нет — системный режим
    return asSystem(async () => {
      // Касса остаётся кассой: новая сессия привязана к тому же устройству
      const old = readCookie(req, REFRESH_COOKIE);
      const deviceId = old ? await refreshDeviceId(old) : null;
      await changePassword(req.user!.accountId, currentPassword, newPassword);
      // Это устройство получает свежую сессию
      await issueRefresh(reply, req.user!.id, sessionMeta(req), deviceId);
      const fresh = await loadAuthUser(req.user!.id);
      if (!fresh) throw new HttpError(401, 'Аккаунт не найден или заблокирован', 'BLOCKED');
      return { ok: true, token: signToken(fresh) };
    });
  });
};
