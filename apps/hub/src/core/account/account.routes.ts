import type { NativeRoutes } from '../../http/native.js';
import { rateLimit } from '../../http/rate-limit.js';
import { HttpError, parseBody } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { isManagerRole } from '../lib/account.js';
import { todayInBusinessTz } from '../lib/clock.js';
import { newBusinessSchema, linkSchema } from './account.schema.js';
import { accountOverview, createBusiness, linkAccount } from './account.service.js';
import { asSystem } from '../../db/pool.js';
import { completeLogin, sessionMeta } from '../auth/index.js';

const linkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  message: { error: 'Слишком много попыток. Подождите 15 минут.', code: 'RATE_LIMIT' },
});

function notPlatform(user: AuthUser) {
  if (user.role === 'superadmin') throw new HttpError(403, 'У администратора системы нет бизнесов', 'PLATFORM_ONLY');
}

/**
 * Аккаунт: один вход — несколько бизнесов. Сводка «Все мои бизнесы», новый бизнес,
 * подключение второго входа (если раньше на каждый бизнес был свой логин).
 * Цифры каждого бизнеса считаются внутри его контекста (RLS) — бизнесы друг в друга не «просвечивают».
 * Родные маршруты Fastify.
 */
export const accountRoutes: NativeRoutes = (r) => {
  const base = { guard: notPlatform };

  r.get('/overview', base, async (req) => {
    const q = req.query as Record<string, unknown>;
    const from = typeof q.from === 'string' ? q.from : todayInBusinessTz();
    const to = typeof q.to === 'string' ? q.to : from;
    return accountOverview(req.user!, from, to);
  });

  r.post('/businesses', base, async (req, reply) => {
    const u = req.user!;
    if (u.role !== 'owner') throw new HttpError(403, 'Новый бизнес добавляет владелец', 'FORBIDDEN');
    const b = parseBody(newBusinessSchema, req.body);
    const memberId = await createBusiness(u, b);
    // Сразу входим в новый бизнес: токены выдаются этому устройству
    reply.code(201);
    return asSystem(() => completeLogin(reply, memberId, sessionMeta(req)));
  });

  r.post('/link', { ...base, rateLimit: linkLimiter }, async (req) => {
    const u = req.user!;
    // Один вход на несколько бизнесов — только у владельца и администратора; у сотрудника в каждом бизнесе свой логин
    if (!isManagerRole(u.role)) throw new HttpError(403, 'Подключать вход может владелец или администратор', 'FORBIDDEN');
    const b = parseBody(linkSchema, req.body, 'Введите логин и пароль другого входа');
    return linkAccount(u, b);
  });
};
