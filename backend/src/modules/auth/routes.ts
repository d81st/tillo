import { Router, type Request, type Response } from 'express';
import bcrypt from 'bcryptjs';
import { createHash, randomBytes } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asSystem, query } from '../../db/pool.js';
import { HttpError, asyncHandler, parseBody } from '../../middleware/errors.js';
import { authRequired, loadAuthUser, signToken, type AuthUser } from '../../middleware/auth.js';
import { config } from '../../config.js';
import { accountBusinesses, isManagerRole, pickLoginMember } from '../../lib/account.js';
import { passwordMatches } from '../../lib/password.js';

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

/**
 * Две вкладки могут обновить один и тот же refresh почти одновременно.
 * Повтор в этом окне — гонка, а не кража. Позже — гасим все сессии входа.
 * В тестах окно можно обнулить через REFRESH_REUSE_GRACE_MS.
 */
function reuseGraceMs(): number {
  const n = Number(process.env.REFRESH_REUSE_GRACE_MS ?? 30_000);
  return Number.isFinite(n) && n >= 0 ? n : 30_000;
}

/** Смена пароля и повтор украденного refresh: старые access- и refresh-токены всего аккаунта больше не действуют */
async function endAccountSessions(accountId: number, reason: string) {
  await query('UPDATE users SET session_epoch = session_epoch + 1 WHERE id = $1', [accountId]);
  await query(
    `UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, $2)
     WHERE revoked_at IS NULL
       AND user_id IN (SELECT id FROM users WHERE COALESCE(account_id, id) = $1)`,
    [accountId, reason],
  );
}

export function sessionMeta(req: Request): { ua: string | null; ip: string | null } {
  const ua = String(req.headers['user-agent'] ?? '').slice(0, 300);
  const ip = String(req.ip ?? '').slice(0, 64);
  return { ua: ua || null, ip: ip || null };
}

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

async function issueRefresh(res: Response, userId: number, meta: { ua: string | null; ip: string | null }) {
  const token = randomBytes(48).toString('base64url');
  await query(
    `INSERT INTO refresh_tokens (user_id, token_hash, expires_at, club_id, user_agent, ip)
     VALUES ($1, $2, now() + ($3 || ' days')::interval, (SELECT club_id FROM users WHERE id = $1), $4, $5)`,
    [userId, hashToken(token), String(config.refreshTtlDays), meta.ua, meta.ip],
  );
  setRefreshCookie(res, token);
}

async function userPayload(u: AuthUser) {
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
    // Автовыход при простое — только сотрудникам; у владельца свой телефон
    idleLogoutMin: u.role === 'owner' || u.role === 'superadmin' ? 0 : u.idleLogoutMin,
    // Все бизнесы этого входа — для переключателя в шапке
    businesses: u.role === 'superadmin' ? [] : await accountBusinesses(u.id),
  };
}

/** Выдать токены записи сотрудника (в нужном бизнесе) и запомнить этот бизнес для следующего входа */
export async function completeLogin(res: Response, userId: number, meta: { ua: string | null; ip: string | null }) {
  const user = await loadAuthUser(userId);
  if (!user) throw new HttpError(403, 'Аккаунт заблокирован', 'BLOCKED');
  if (user.clubBlocked) throw new HttpError(403, 'Клуб заблокирован. Обратитесь к администратору системы.', 'CLUB_BLOCKED');
  await issueRefresh(res, user.id, meta);
  await query('UPDATE users SET last_seen_at = now() WHERE id = $1', [user.id]);
  await query('UPDATE users SET last_member_id = $1 WHERE id = $2', [user.id, user.accountId]);
  res.json({ token: signToken(user), user: await userPayload(user) });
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
        role: string;
        failed_logins: number;
        locked_until: Date | null;
      }>(
        // Пароль — только у основной записи аккаунта; связанные записи в других бизнесах без пароля
        `SELECT id, password_hash, role, failed_logins, locked_until FROM users
         WHERE LOWER(username) = LOWER($1) AND account_id IS NULL`,
        [username.trim()],
      );
      const user = rows[0];
      if (user?.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
        const mins = Math.ceil((new Date(user.locked_until).getTime() - Date.now()) / 60000);
        throw new HttpError(429, `Слишком много неудачных попыток. Попробуйте через ${mins} мин.`, 'LOCKED');
      }
      if (!(await passwordMatches(user?.password_hash, password)) || !user) {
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
      await query('UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1', [user.id]);
      // Несколько бизнесов: открываем последний, где сотрудник активен и бизнес не заблокирован
      // Доступного бизнеса нет — completeLogin основной записи объяснит причину (сотрудник отключён / бизнес заблокирован)
      const member = user.role === 'superadmin' ? user.id : ((await pickLoginMember(user.id)) ?? user.id);
      await completeLogin(res, member, sessionMeta(req));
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
      const hash = hashToken(token);
      // Один победитель: повтор того же refresh уже не находит строку с revoked_at IS NULL
      const { rows: claimed } = await query<{ user_id: number }>(
        `UPDATE refresh_tokens SET revoked_at = now()
         WHERE token_hash = $1 AND revoked_at IS NULL AND expires_at > now()
         RETURNING user_id`,
        [hash],
      );
      if (!claimed[0]) {
        const { rows } = await query<{ user_id: number; revoked_at: Date | null }>(
          'SELECT user_id, revoked_at FROM refresh_tokens WHERE token_hash = $1 AND expires_at > now()',
          [hash],
        );
        const row = rows[0];
        if (row?.revoked_at) {
          const age = Date.now() - new Date(row.revoked_at).getTime();
          if (age >= reuseGraceMs()) {
            const { rows: acc } = await query<{ id: number }>(
              'SELECT COALESCE(account_id, id) AS id FROM users WHERE id = $1',
              [row.user_id],
            );
            if (acc[0]) await endAccountSessions(acc[0].id, 'reuse');
            setRefreshCookie(res, null);
            throw new HttpError(401, 'Сессия закрыта: этот вход использовали повторно. Войдите заново.', 'SESSION_REUSE');
          }
          // Куку не трогаем: её только что заменила вкладка, которая успела обновить сессию
          throw new HttpError(401, 'Сессия уже обновлена в другой вкладке', 'REFRESH_RACE');
        }
        setRefreshCookie(res, null);
        throw new HttpError(401, 'Сессия истекла, войдите заново', 'NO_REFRESH');
      }
      const user = await loadAuthUser(claimed[0].user_id);
      if (!user) {
        setRefreshCookie(res, null);
        throw new HttpError(401, 'Аккаунт не найден или заблокирован', 'BLOCKED');
      }
      if (user.clubBlocked) {
        setRefreshCookie(res, null);
        throw new HttpError(403, 'Клуб заблокирован. Обратитесь к администратору системы.', 'CLUB_BLOCKED');
      }
      await issueRefresh(res, user.id, sessionMeta(req));
      res.json({ token: signToken(user), user: await userPayload(user) });
    });
  }),
);

// Переключиться на другой бизнес того же входа: новые токены с записью сотрудника в том бизнесе
authRouter.post(
  '/switch',
  authRequired,
  asyncHandler(async (req, res) => {
    const { clubId } = parseBody(z.object({ clubId: z.number().int().positive() }), req.body, 'Выберите бизнес');
    // Переключаются между бизнесами только владелец и администратор
    if (!isManagerRole(req.user!.role)) throw new HttpError(403, 'Переключать бизнесы может владелец или администратор', 'FORBIDDEN');
    await asSystem(async () => {
      const { rows } = await query<{ id: number; is_active: boolean; status: string; role: string }>(
        `SELECT u.id, u.is_active, c.status, u.role FROM users u JOIN clubs c ON c.id = u.club_id
         WHERE COALESCE(u.account_id, u.id) = $1 AND u.club_id = $2`,
        [req.user!.accountId, clubId],
      );
      const m = rows[0];
      if (!m || !m.is_active) throw new HttpError(404, 'Этого бизнеса нет в вашем аккаунте', 'NOT_MEMBER');
      if (!isManagerRole(m.role)) throw new HttpError(403, 'В этом бизнесе у вас роль сотрудника — войдите его отдельным логином', 'NOT_MANAGER');
      if (m.status === 'blocked') throw new HttpError(403, 'Бизнес заблокирован. Обратитесь к администратору системы.', 'CLUB_BLOCKED');
      // Старая сессия этого устройства больше не нужна
      const token = readCookie(req, REFRESH_COOKIE);
      if (token) await query(`UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, 'switch') WHERE token_hash = $1`, [hashToken(token)]);
      await completeLogin(res, m.id, sessionMeta(req));
    });
  }),
);

authRouter.post(
  '/logout',
  asyncHandler(async (req, res) => {
    // Клуб ещё не известен: вход и токены — в системном режиме
    await asSystem(async () => {
      const token = readCookie(req, REFRESH_COOKIE);
      if (token) await query(`UPDATE refresh_tokens SET revoked_at = now(), ended_reason = COALESCE(ended_reason, 'logout') WHERE token_hash = $1`, [hashToken(token)]);
      setRefreshCookie(res, null);
      res.json({ ok: true });
    });
  }),
);

authRouter.get(
  '/me',
  authRequired,
  asyncHandler(async (req, res) => {
    res.json(await userPayload(req.user!));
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
    // Пароль — у основной записи аккаунта (общий для всех бизнесов); у суперадмина клуба нет — системный режим
    await asSystem(async () => {
      const { rows } = await query<{ password_hash: string }>('SELECT password_hash FROM users WHERE id = $1', [req.user!.accountId]);
      if (!rows[0] || !(await bcrypt.compare(currentPassword, rows[0].password_hash))) {
        throw new HttpError(400, 'Текущий пароль неверен', 'VALIDATION', 'currentPassword');
      }
      const hash = await bcrypt.hash(newPassword, 10);
      await query('UPDATE users SET password_hash = $1, must_change_password = FALSE WHERE id = $2', [hash, req.user!.accountId]);
      // Новый пароль выкидывает все устройства во всех бизнесах аккаунта, включая ещё живые access-токены.
      // Это устройство получает свежую сессию.
      await endAccountSessions(req.user!.accountId, 'password');
      await issueRefresh(res, req.user!.id, sessionMeta(req));
      const fresh = await loadAuthUser(req.user!.id);
      if (!fresh) throw new HttpError(401, 'Аккаунт не найден или заблокирован', 'BLOCKED');
      res.json({ ok: true, token: signToken(fresh) });
    });
  }),
);
