import { z } from 'zod';
import { openFn } from '../../http/rpc.js';
import { rateLimit } from '../../http/rate-limit.js';
import { asSystem } from '../../db/pool.js';
import { completeLogin, sessionMeta } from '../auth/index.js';
import { signupSchema } from './signup.schema.js';
import { registerBusiness, signupInfo } from './signup.service.js';

const limiterMessage = { error: 'Слишком много попыток регистрации. Попробуйте позже.', code: 'RATE_LIMIT' };

// Любые попытки: подбор занятых логинов и перебор полей
const attemptLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, message: limiterMessage });
// Удачные регистрации с одного адреса за сутки. Не слишком мало: у мобильных операторов один адрес на многих людей
const createLimiter = rateLimit({ windowMs: 24 * 60 * 60 * 1000, limit: 10, skipFailedRequests: true, message: limiterMessage });

/** Самостоятельная регистрация бизнеса (rpc.signup.*): без входа, поэтому с лимитами по адресу */
export const signupFns = {
  /** Открыта ли регистрация и сколько дней пробный период */
  info: openFn
    .route({ method: 'GET' })
    .input(z.object({}).optional())
    .handler(() => signupInfo()),

  /** Зарегистрировать бизнес и сразу войти: токены выдаются этому устройству */
  register: openFn
    .meta({
      // Оба лимита по очереди
      rateLimit: async (req, reply) => {
        await attemptLimiter(req, reply);
        await createLimiter(req, reply);
      },
    })
    .input(signupSchema)
    .handler(async ({ input, context: { request, reply } }) => {
      const ownerId = await registerBusiness(input);
      return asSystem(() => completeLogin(reply, ownerId, sessionMeta(request)));
    }),
};
