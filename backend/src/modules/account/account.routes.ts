import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { HttpError, asyncHandler, parseBody } from '../../middleware/errors.js';
import { authRequired } from '../../middleware/auth.js';
import { isManagerRole } from '../../core/account.js';
import { todayInBusinessTz } from '../../core/clock.js';
import { newBusinessSchema, linkSchema } from './account.schema.js';
import { accountOverview, createBusiness, linkAccount } from './account.service.js';
import { asSystem } from '../../db/pool.js';
import { completeLogin, sessionMeta } from '../auth/index.js';

/**
 * Аккаунт: один вход — несколько бизнесов. Сводка «Все мои бизнесы», новый бизнес,
 * подключение второго входа (если раньше на каждый бизнес был свой логин).
 * Цифры каждого бизнеса считаются внутри его контекста (RLS) — бизнесы друг в друга не «просвечивают».
 */
export const accountRouter = Router();

accountRouter.use(authRequired, (req, _res, next) => {
  if (req.user!.role === 'superadmin') {
    next(new HttpError(403, 'У администратора системы нет бизнесов', 'PLATFORM_ONLY'));
    return;
  }
  next();
});

const linkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много попыток. Подождите 15 минут.', code: 'RATE_LIMIT' },
});

accountRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const from = typeof req.query.from === 'string' ? req.query.from : todayInBusinessTz();
    const to = typeof req.query.to === 'string' ? req.query.to : from;
    res.json(await accountOverview(req.user!, from, to));
  }),
);

accountRouter.post(
  '/businesses',
  asyncHandler(async (req, res) => {
    const u = req.user!;
    if (u.role !== 'owner') throw new HttpError(403, 'Новый бизнес добавляет владелец', 'FORBIDDEN');
    const b = parseBody(newBusinessSchema, req.body);
    const memberId = await createBusiness(u, b);
    // Сразу входим в новый бизнес: токены выдаются этому устройству
    await asSystem(() => completeLogin(res.status(201), memberId, sessionMeta(req)));
  }),
);

accountRouter.post(
  '/link',
  linkLimiter,
  asyncHandler(async (req, res) => {
    const u = req.user!;
    // Один вход на несколько бизнесов — только у владельца и администратора; у сотрудника в каждом бизнесе свой логин
    if (!isManagerRole(u.role)) throw new HttpError(403, 'Подключать вход может владелец или администратор', 'FORBIDDEN');
    const b = parseBody(linkSchema, req.body, 'Введите логин и пароль другого входа');
    res.json(await linkAccount(u, b));
  }),
);
