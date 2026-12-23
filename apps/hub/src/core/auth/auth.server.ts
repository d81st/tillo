import { z } from 'zod';
import { fn, openFn } from '../../http/rpc.js';
import { rateLimit } from '../../http/rate-limit.js';
import { asSystem } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import { loadAuthUser, signToken } from '../../middleware/auth.js';
import { isManagerRole } from '../lib/account.js';
import { changePasswordSchema, loginCodeSchema, loginSchema, switchSchema } from './auth.schema.js';
import { finishLoginCode, loginCodeChat, startLoginCode } from './auth.twostep.js';
import { SessionError, changePassword, claimRefresh, memberOnPage, refreshDeviceId, revokeRefresh, switchTarget, userPayload, verifyCredentials } from './auth.service.js';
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

const none = z.object({}).optional();

/**
 * Вход и сессия устройства (rpc.auth.*). Refresh-токен — в httpOnly-cookie с путём /api/rpc/auth: её получают только
 * эти функции. Клуб на входе ещё не известен: вход и токены — в системном режиме (asSystem).
 */
export const authFns = {
  login: openFn
    .meta({ rateLimit: loginLimiter, invalid: 'Введите логин и пароль' })
    .input(loginSchema)
    .handler(({ input, context: { request, reply } }) =>
      asSystem(async () => {
        // Касса клуба: ключ устройства в заголовке. Отключённое устройство — отказ, браузер забудет ключ
        const token = deviceToken(request);
        const device = token ? await resolveDevice(token) : null;
        if (token && !device) throw new HttpError(401, 'Это устройство отключено от кассы — подключите его заново кодом из CRM', 'DEVICE_REVOKED');
        let member = await verifyCredentials(input.username, input.password);
        if (device) member = await memberOnDevice(member, device);
        else if (input.page) member = await memberOnPage(member, input.page);
        // Вход с кодом из Telegram (глава 33): пароль верный — билет и код в бот; касса — сама второй ключ
        const twoStep = device ? null : await loginCodeChat(member);
        if (twoStep) return startLoginCode(member, twoStep, sessionMeta(request));
        return completeLogin(reply, member, sessionMeta(request), device);
      }),
    ),

  /** Второй шаг входа: билет и код из Telegram → те же токены, что у обычного входа */
  loginCode: openFn
    .meta({ rateLimit: loginLimiter, invalid: 'Введите 6 цифр из Telegram' })
    .input(loginCodeSchema)
    .handler(({ input, context: { request, reply } }) =>
      asSystem(async () => completeLogin(reply, await finishLoginCode(input.ticket, input.code), sessionMeta(request), null)),
    ),

  /** Новый access-токен по refresh-cookie (с ротацией) */
  refresh: openFn.input(none).handler(({ context: { request, reply } }) =>
    asSystem(async () => {
      const token = readCookie(request, REFRESH_COOKIE);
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
        await issueRefresh(reply, user.id, sessionMeta(request), device?.id ?? null);
        if (device) await touchDevice(device, user.id);
        return { token: signToken(user), user: await userPayload(user) };
      } catch (err) {
        if (err instanceof SessionError && err.clearCookie) setRefreshCookie(reply, null);
        throw err;
      }
    }),
  ),

  /** Перейти в другой бизнес того же входа: новые токены с записью сотрудника в том бизнесе */
  switch: fn
    .meta({ setsCookie: true, invalid: 'Выберите бизнес' })
    .input(switchSchema)
    .handler(({ input, context: { request, reply, user } }) => {
      // Переключаются между бизнесами только владелец и администратор
      if (!isManagerRole(user.role)) throw new HttpError(403, 'Переключать бизнесы может владелец или администратор', 'FORBIDDEN');
      return asSystem(async () => {
        const token = readCookie(request, REFRESH_COOKIE);
        // Касса принадлежит одному бизнесу: переключаться на ней некуда
        if (token && (await refreshDeviceId(token))) throw new HttpError(403, 'На кассе работают только в её бизнесе — переключитесь с телефона или компьютера', 'DEVICE_BUSINESS');
        const memberId = await switchTarget(user.accountId, input.businessId);
        // Старая сессия этого устройства больше не нужна
        if (token) await revokeRefresh(token, 'switch');
        return completeLogin(reply, memberId, sessionMeta(request));
      });
    }),

  logout: openFn.input(none).handler(({ context: { request, reply } }) =>
    asSystem(async () => {
      const token = readCookie(request, REFRESH_COOKIE);
      if (token) await revokeRefresh(token, 'logout');
      setRefreshCookie(reply, null);
      return { ok: true };
    }),
  ),

  me: fn
    .route({ method: 'GET' })
    .input(none)
    .handler(({ context }) => userPayload(context.user)),

  changePassword: fn
    .meta({ setsCookie: true })
    .input(changePasswordSchema)
    .handler(({ input, context: { request, reply, user } }) =>
      // У суперадмина клуба нет — системный режим
      asSystem(async () => {
        // Касса остаётся кассой: новая сессия привязана к тому же устройству
        const old = readCookie(request, REFRESH_COOKIE);
        const deviceId = old ? await refreshDeviceId(old) : null;
        await changePassword(user.accountId, input.currentPassword, input.newPassword);
        // Это устройство получает свежую сессию
        await issueRefresh(reply, user.id, sessionMeta(request), deviceId);
        const fresh = await loadAuthUser(user.id);
        if (!fresh) throw new HttpError(401, 'Аккаунт не найден или заблокирован', 'BLOCKED');
        return { ok: true, token: signToken(fresh) };
      }),
    ),
};
