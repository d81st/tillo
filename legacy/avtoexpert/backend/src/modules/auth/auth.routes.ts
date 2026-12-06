import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import type { z } from 'zod';
import {
  HttpError,
  tooManyRequests,
  unauthorized,
} from '../../common/errors/httpError.js';
import { validate } from '../../common/middleware/validate.js';
import { uuidParamsSchema } from '../../common/schemas/common.js';
import { logger } from '../../shared/logger/logger.js';
import { loginSchema, passwordChangeSchema } from './auth.schemas.js';
import { authService, REFRESH_TOKEN_COOKIE } from './auth.service.js';
import { LOCKOUT_WINDOW_MS, lockoutService } from './lockout.service.js';
import {
  type AuthRequest,
  authMiddleware,
  authMiddlewareAllowPendingPassword,
  requireCreator,
  requireSession,
} from './middleware/auth.js';
import { sessionService } from './sessions.service.js';

const router = Router();

/**
 * Seconds advertised to clients via the `Retry-After` header (and mirrored in
 * `error.details.retry_after_seconds`) when a request is denied because the
 * (client_ip, email) key is in the 15-minute lockout window.
 */
const LOCKOUT_RETRY_AFTER_SECONDS = Math.ceil(LOCKOUT_WINDOW_MS / 1000);

/** Stable fallback when `req.ip` cannot be derived (e.g. unit-test harness). */
const UNKNOWN_CLIENT_IP = 'unknown';

/** Per-IP throttle for token refresh: 10 requests per minute. */
const refreshLimiter = rateLimit({
  windowMs: 60_000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
});

/**
 * Login endpoint.
 *
 * Sequence:
 * 1. Resolve `(client_ip, email)` lockout key.
 * 2. **Before** verifying the password, ask `lockoutService.isLocked` — if
 * the key has accumulated ≥ `LOCKOUT_THRESHOLD` failures in the sliding
 * window, reject with 429 and `Retry-After: 900`. This ordering
 * is mandatory: it ensures bcrypt is not even invoked for locked keys.
 * The locked branch has no side effects on the failure counter.
 * 3. Verify credentials via `authService.login`. On failure emit one
 * `logger.warn('auth_failure'...)` security log line and then call
 * `lockoutService.recordFailure` (which itself emits an `auth_lockout`
 * log line on threshold crossing). Re-throw the 401.
 * 4. On success: clear the failure counter via `lockoutService.recordSuccess`,
 * mint tokens, set the three cookies, emit one
 * `logger.info('auth_success'...)` security log line, and return ONLY
 * the profile in the body — no JWT in the response body.
 */
router.post('/login', validate({ body: loginSchema }), async (req, res) => {
  const { login, password } = req.body as z.infer<typeof loginSchema>;
  const clientIp = req.ip ?? UNKNOWN_CLIENT_IP;
  const userAgent = req.get('user-agent') ?? null;
  const lockoutKey = { clientIp, email: login };

  // lockout check MUST run before password verification.
  if (await lockoutService.isLocked(lockoutKey)) {
    throw tooManyRequests(
      'Too many failed login attempts. Try again later.',
      LOCKOUT_RETRY_AFTER_SECONDS,
    );
  }

  let creator: Awaited<ReturnType<typeof authService.login>>;
  try {
    creator = await authService.login(login, password);
  } catch (err) {
    // Only 401 from authService.login counts as an authentication failure;
    // unexpected errors (DB outage, etc.) are not lockout-eligible.
    if (err instanceof HttpError && err.statusCode === 401) {
      logger.warn('auth_failure', {
        category: 'security',
        eventType: 'auth_failure',
        emailOrUserId: login,
        clientIp,
        userAgent,
      });
      await lockoutService.recordFailure(lockoutKey);
    }
    throw err;
  }

  await lockoutService.recordSuccess(lockoutKey);

  const session = await sessionService.create(creator.id, userAgent, clientIp);
  const tokens = authService.issueTokens({
    creatorId: creator.id,
    fullName: creator.full_name,
    // `role` is stored as `varchar(50)` but constrained to the
    // 'creator' | 'admin' set (see schema); cast accordingly.
    role: creator.role as 'creator' | 'admin',
    sessionId: session.id,
    generation: session.generation,
  });
  authService.setAuthCookies(res, tokens);

  logger.info('auth_success', {
    category: 'security',
    eventType: 'auth_success',
    actorUserId: creator.id,
    emailOrUserId: login,
    clientIp,
    userAgent,
  });

  // response body MUST NOT contain a JWT.
  res.json(creator);
});

/**
 * «Выйти»: закрывает сеанс этого устройства (id — из подписанного refresh-токена;
 * истёкший токен тоже годится, чтобы закрыть сеанс), затем стирает cookie.
 * Вход не требуется: стереть cookie безопасно и без него.
 */
router.post('/session/logout', async (req, res) => {
  const refreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE] as
    | string
    | undefined;
  if (refreshToken) {
    try {
      const claims = authService.verifyRefreshToken(refreshToken, {
        ignoreExpiration: true,
      });
      await sessionService.revokeOwn(claims.sid, claims.id);
    } catch {
      // Неверный токен — закрывать нечего.
    }
  }
  authService.clearAuthCookies(res);
  res.status(204).end();
});

/**
 * Продление входа: проверяет сеанс и поколение refresh-токена, выдаёт новые
 * access, refresh и CSRF. Имя и роль — из базы, а не из токена: удалённый
 * пользователь или снятый администратор не продлят вход.
 */
router.post('/session/refresh', refreshLimiter, async (req, res) => {
  const refreshToken = req.cookies?.[REFRESH_TOKEN_COOKIE] as
    | string
    | undefined;

  try {
    const claims = authService.verifyRefreshToken(refreshToken);
    const creator = await authService
      .getCurrentUser(claims.id)
      .catch(() => null);
    if (!creator) throw unauthorized('Invalid refresh token');

    const generation = await sessionService.rotate(
      claims.sid,
      claims.gen,
      claims.id,
      { userAgent: req.get('user-agent') ?? null, ip: req.ip ?? null },
    );
    const tokens = authService.issueTokens({
      creatorId: creator.id,
      fullName: creator.full_name,
      role: creator.role as 'creator' | 'admin',
      sessionId: claims.sid,
      generation,
    });
    authService.setAuthCookies(res, tokens);
    res.json({ ok: true });
  } catch (error) {
    // Сеанс закрыт или токен неверный — стереть cookie; сбой базы вход не трогает.
    if (error instanceof HttpError && error.statusCode === 401) {
      authService.clearAuthCookies(res);
    }
    throw error;
  }
});

/** Устройства, где выполнен вход (активные сеансы), и можно ли закрывать другие. */
router.get('/sessions', authMiddleware, async (req: AuthRequest, res) => {
  res.json(
    await sessionService.list(requireCreator(req).id, requireSession(req)),
  );
});

/** «Выйти на всех других устройствах». */
router.post(
  '/sessions/revoke-others',
  authMiddleware,
  async (req: AuthRequest, res) => {
    const actorUserId = requireCreator(req).id;
    const count = await sessionService.revokeOthers(
      actorUserId,
      requireSession(req),
    );
    logger.info('sessions_revoked', {
      category: 'security',
      eventType: 'sessions_revoked',
      actorUserId,
      count,
    });
    res.json({ revoked: count });
  },
);

/** Завершить сеанс другого устройства. */
router.delete(
  '/sessions/:id',
  authMiddleware,
  validate({ params: uuidParamsSchema }),
  async (req: AuthRequest, res) => {
    const actorUserId = requireCreator(req).id;
    await sessionService.revokeOne(
      actorUserId,
      requireSession(req),
      req.params.id as string,
    );
    logger.info('session_revoked', {
      category: 'security',
      eventType: 'session_revoked',
      actorUserId,
      targetResourceId: req.params.id,
    });
    res.status(204).end();
  },
);

router.get(
  '/me',
  authMiddlewareAllowPendingPassword,
  async (req: AuthRequest, res) => {
    const user = await authService.getCurrentUser(requireCreator(req).id);
    res.json(user);
  },
);

/** Попытки смены пароля (подбор текущего): 10 за 15 минут с адреса. */
const passwordLimiter = rateLimit({
  windowMs: 15 * 60_000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Слишком много попыток. Попробуйте через 15 минут' },
});

/** Смена своего пароля; временный пароль от администратора меняется здесь же. */
router.post(
  '/password',
  passwordLimiter,
  authMiddlewareAllowPendingPassword,
  validate({ body: passwordChangeSchema }),
  async (req: AuthRequest, res) => {
    const actorUserId = requireCreator(req).id;
    const { current_password, new_password } = req.body as z.infer<
      typeof passwordChangeSchema
    >;
    const { revoked } = await authService.changePassword(
      actorUserId,
      requireSession(req),
      current_password,
      new_password,
    );
    logger.info('password_change', {
      category: 'security',
      eventType: 'password_change',
      actorUserId,
      sessionsRevoked: revoked,
    });
    res.json({ ok: true, sessions_revoked: revoked });
  },
);

export default router;
