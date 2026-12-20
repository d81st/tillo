import { fn } from '../../http/rpc.js';
import { rateLimit } from '../../http/rate-limit.js';
import { asSystem } from '../../db/pool.js';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { isManagerRole } from '../lib/account.js';
import { todayInBusinessTz } from '../lib/clock.js';
import { isoDates } from '../lib/iso.js';
import { completeLogin, sessionMeta } from '../auth/index.js';
import { linkSchema, newBusinessSchema, overviewSchema } from './account.schema.js';
import { accountOverview, createBusiness, linkAccount } from './account.service.js';

const linkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  message: { error: 'Слишком много попыток. Подождите 15 минут.', code: 'RATE_LIMIT' },
});

function notPlatform(user: AuthUser) {
  if (user.role === 'superadmin') throw new HttpError(403, 'У администратора системы нет бизнесов', 'PLATFORM_ONLY');
}

const mine = fn.meta({ preGuard: notPlatform });

/**
 * Аккаунт (rpc.account.*): один вход — несколько бизнесов. Сводка «Все мои бизнесы», новый бизнес,
 * подключение второго входа (если раньше на каждый бизнес был свой логин).
 * Цифры каждого бизнеса считаются внутри его контекста (RLS) — бизнесы друг в друга не «просвечивают».
 */
export const accountFns = {
  overview: mine
    .route({ method: 'GET' })
    .input(overviewSchema.optional())
    .handler(async ({ input, context }) => {
      const from = input?.from ?? todayInBusinessTz();
      return isoDates(await accountOverview(context.user, from, input?.to ?? from));
    }),

  /** Новый бизнес владельца — и сразу вход в него этим устройством */
  createBusiness: mine
    .meta({ setsCookie: true })
    .input(newBusinessSchema)
    .handler(async ({ input, context: { request, reply, user } }) => {
      if (user.role !== 'owner') throw new HttpError(403, 'Новый бизнес добавляет владелец', 'FORBIDDEN');
      const memberId = await createBusiness(user, input);
      return asSystem(() => completeLogin(reply, memberId, sessionMeta(request)));
    }),

  link: mine
    .meta({
      // Один вход на несколько бизнесов — только у владельца и администратора; у сотрудника в каждом бизнесе свой логин
      guard: (u) => {
        if (!isManagerRole(u.role)) throw new HttpError(403, 'Подключать вход может владелец или администратор', 'FORBIDDEN');
      },
      rateLimit: linkLimiter,
      invalid: 'Введите логин и пароль другого входа',
    })
    .input(linkSchema)
    .handler(({ input, context }) => linkAccount(context.user, input)),
};
