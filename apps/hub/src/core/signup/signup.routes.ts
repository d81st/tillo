import type { NativeRoutes } from '../../http/native.js';
import { rateLimit } from '../../http/rate-limit.js';
import { asSystem } from '../../db/pool.js';
import { parseBody } from '../../middleware/errors.js';
import { completeLogin, sessionMeta } from '../auth/index.js';
import { signupSchema } from './signup.schema.js';
import { registerBusiness, signupInfo } from './signup.service.js';

const limiterMessage = { error: 'Слишком много попыток регистрации. Попробуйте позже.', code: 'RATE_LIMIT' };

// Любые попытки: подбор занятых логинов и перебор полей
const attemptLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, message: limiterMessage });
// Удачные регистрации с одного адреса за сутки. Не слишком мало: у мобильных операторов один адрес на многих людей
const createLimiter = rateLimit({ windowMs: 24 * 60 * 60 * 1000, limit: 10, skipFailedRequests: true, message: limiterMessage });

/** Самостоятельная регистрация бизнеса: без входа, поэтому с лимитами по адресу. Родные маршруты Fastify. */
export const signupRoutes: NativeRoutes = (r) => {
  r.get('/', { open: true }, async () => signupInfo());
  r.post(
    '/',
    {
      open: true,
      // Оба лимита по очереди, как два middleware Express
      rateLimit: async (req, reply) => {
        await attemptLimiter(req, reply);
        await createLimiter(req, reply);
      },
    },
    async (req, reply) => {
      const b = parseBody(signupSchema, req.body);
      const ownerId = await registerBusiness(b);
      // Сразу входим: токены выдаются этому устройству
      reply.code(201);
      return asSystem(() => completeLogin(reply, ownerId, sessionMeta(req)));
    },
  );
};
