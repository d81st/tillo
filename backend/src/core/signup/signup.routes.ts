import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { asSystem } from '../../db/pool.js';
import { asyncHandler, parseBody } from '../../middleware/errors.js';
import { completeLogin, sessionMeta } from '../auth/index.js';
import { signupSchema } from './signup.schema.js';
import { registerBusiness, signupInfo } from './signup.service.js';

/** Самостоятельная регистрация бизнеса: без входа, поэтому с лимитами по адресу */
export const signupRouter = Router();

const limiterMessage = { error: 'Слишком много попыток регистрации. Попробуйте позже.', code: 'RATE_LIMIT' };

// Любые попытки: подбор занятых логинов и перебор полей
const attemptLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false, message: limiterMessage });
// Удачные регистрации с одного адреса за сутки. Не слишком мало: у мобильных операторов один адрес на многих людей
const createLimiter = rateLimit({
  windowMs: 24 * 60 * 60 * 1000,
  limit: 10,
  skipFailedRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: limiterMessage,
});

signupRouter.get(
  '/',
  asyncHandler(async (_req, res) => {
    res.json(await signupInfo());
  }),
);

signupRouter.post(
  '/',
  attemptLimiter,
  createLimiter,
  asyncHandler(async (req, res) => {
    const b = parseBody(signupSchema, req.body);
    const ownerId = await registerBusiness(b);
    // Сразу входим: токены выдаются этому устройству
    await asSystem(() => completeLogin(res.status(201), ownerId, sessionMeta(req)));
  }),
);
