import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asSystem, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody } from '../../middleware/errors.js';
import { authRequired, loadAuthUser, signToken, type AuthUser } from '../../middleware/auth.js';
import { config } from '../../config.js';

export const authRouter = Router();

const REFRESH_COOKIE = 'gc_refresh';
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

// Лимит попыток входа с одного адреса
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 20,
  // Считаем только неудачные попытки: кассиры клуба часто входят с одного IP
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много попыток входа. Подождите 15 минут.', code: 'RATE_LIMIT' },
});

function readCookie(req: Request, name: string): string | null {
  const raw = req.headers.cookie ?? '';
  for (const part of raw.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return null;
}

const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

function setRefreshCookie(res: Response, token: string | null) {
  res.cookie(REFRESH_COOKIE, token ?? '', {
    httpOnly: true,
    // За прокси Render запрос приходит по HTTPS (trust proxy) — тогда cookie только для HTTPS
    secure: config.isProd || res.req.secure,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: token ? config.refreshTtlDays * 86400 * 1000 : 0,
  });
}

async function issueRefresh(res: Response, userId: number) {
  const token = randomBytes(48).toString('base64url');
  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, club_id)
     VALUES ($1, $2, now() + ($3 || ' days')::interval, (SELECT club_id FROM users WHERE id = $1))`,
    [userId, hashToken(token), String(config.refreshTtlDays)],
  );
  setRefreshCookie(res, token);
}

function userPayload(u: AuthUser) {
  return {
    id: u.id,
    username: u.username,
    fullName: u.fullName,
    role: u.role,
    permissions: u.permissions,
    discountLimitPct: u.discountLimitPct,
    writeoffLimit: u.role === 'owner' || u.role === 'superadmin' ? null : u.writeoffLimit,
    clubId: u.clubId,
    clubName: u.clubName,
    mustChangePassword: u.mustChangePassword,
    modules: u.modules,
    industry: u.industry,
    onboardingDone: u.onboardingDone,
  };
}

async function completeLogin(res: Response, userId: number) {
  const user = await loadAuthUser(userId);
  if (!user) throw new HttpError(403, 'Аккаунт заблокирован', 'BLOCKED');
  if (user.clubBlocked) throw new HttpError(403, 'Клуб заблокирован. Обратитесь к администратору системы.', 'CLUB_BLOCKED');
  await issueRefresh(res, user.id);
  await query('UPDATE users SET failed_logins = 0, locked_until = NULL, last_seen_at = now() WHERE id = $1', [user.id]);
  res.json({ token: signToken(user), user: userPayload(user) });
}

authRouter.post(
  '/login',
  loginLimiter,
  asyncHandler(async (req, res) => {
    // Клуб ещё не известен: вход и токены — в системном режиме
    await asSystem(async () => {
      const { username, password } = parseBody(
        z.object({ username: z.string().min(1), password: z.string().min(1) }),
        req.body,
        'Введите логин и пароль',
      );
      // Логин без учёта регистра и случайных пробелов (телефонные клавиатуры)
      const { rows } = await query<{
        id: number;
        password_hash: string;
        is_active: boolean;
        failed_logins: number;
        locked_until: Date | null;
      }>(
        'SELECT id, password_hash, is_active, failed_logins, locked_until FROM users WHERE LOWER(username) = LOWER($1)',
        [username.trim()],
      );
      const user = rows[0];
      if (user?.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
        const mins = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60000);
        throw new HttpError(429, `Слишком много неудачных попыток. Попробуйте через ${mins} мин.`, 'LOCKED');
      }
      if (!user || !(await bcrypt.compare(password, user.password_hash))) {
        if (user) {
          const failed = user.failed_logins + 1;
          // После MAX_FAILED неудач подряд — блокировка на LOCK_MINUTES, счётчик обнуляется
          const lock = failed >= MAX_FAILED;
          await query(
            `UPDATE users SET failed_logins = $1,
                    locked_until = CASE WHEN $2 THEN now() + interval '${LOCK_MINUTES} minutes' ELSE NULL END
             WHERE id = $3`,
            [lock ? 0 : failed, lock, user.id],
          );
        }
        throw new HttpError(401, 'Неверный логин или пароль', 'BAD_CREDENTIALS');
      }
      if (!user.is_active) throw new HttpError(403, 'Аккаунт заблокирован', 'BLOCKED');
      await completeLogin(res, user.id);
    });
  }),
);

// Обновление access-токена по refresh-cookie (с ротацией)
authRouter.post(
  '/refresh',
  asyncHandler(async (req, res) => {
    // Клуб ещё не известен: вход и токены — в системном режиме
    await asSystem(async () => {
      const token = readCookie(req, REFRESH_COOKIE);
      if (!token) throw new HttpError(401, 'Сессия истекла, войдите заново', 'NO_REFRESH');
      const { rows } = await query<{ id: number; user_id: number }>(
        `UPDATE refresh_tokens SET revoked_at = now()
         WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
         RETURNING id, user_id`,
        [hashToken(token)],
      );
      if (!rows[0]) {
        setRefreshCookie(res, null);
        throw new HttpError(401, 'Сессия истекла, войдите заново', 'NO_REFRESH');
      }
      const user = await loadAuthUser(rows[0].user_id);
      if (!user) {
        setRefreshCookie(res, null);
        throw new HttpError(401, 'Аккаунт не найден или заблокирован', 'BLOCKED');
      }
      if (user.clubBlocked) {
        setRefreshCookie(res, null);
        throw new HttpError(403, 'Клуб заблокирован. Обратитесь к администратору системы.', 'CLUB_BLOCKED');
      }
      await issueRefresh(res, user.id);
      res.json({ token: signToken(user), user: userPayload(user) });
    });
  }),
);

authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    // Клуб ещё не известен: вход и токены — в системном режиме
    await asSystem(async () => {
      const token = readCookie(req, REFRESH_COOKIE);
      if (token) await query('UPDATE refresh_tokens SET revoked_at = now() WHERE token_hash = $1', [hashToken(token)]);
      setRefreshCookie(res, null);
      res.json({ ok: true });
    });
  }),
);

authRouter.get(
  '/me',
  authRequired,
  asyncHandler(async (req, res) => {
    res.json(userPayload(req.user!));
  }),
);

authRouter.post(
  '/change-password',
  authRequired,
  asyncHandler(async (req, res) => {
    const { currentPassword, newPassword } = parseBody(
      z.object({
        currentPassword: z.string().min(1, 'Введите текущий пароль'),
        newPassword: z.string().min(8, 'Новый пароль — минимум 8 символов'),
      }),
      req.body,
    );
    if (newPassword === currentPassword) {
      throw new HttpError(400, 'Новый пароль должен отличаться от текущего', 'VALIDATION', 'newPassword');
    }
    // Строка пользователя по id из токена; у суперадмина клуба нет — поэтому системный режим
    await asSystem(async () => {
      const { rows } = await query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [req.user!.id]);
      if (!rows[0] || !(await bcrypt.compare(currentPassword, rows[0].password_hash))) {
        throw new HttpError(400, 'Текущий пароль неверен', 'VALIDATION', 'currentPassword');
      }
      const hash = await bcrypt.hash(newPassword, 10);
      await query('UPDATE users SET password_hash = $1, must_change_password = FALSE WHERE id = $2', [hash, req.user!.id]);
    });
    res.json({ ok: true });
  }),
);
