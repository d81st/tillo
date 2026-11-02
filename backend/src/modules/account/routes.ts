import { Router } from 'express';
import rateLimit from 'express-rate-limit';
import { z } from 'zod';
import { asSystem, pool, withClubContext } from '../../db/pool.js';
import { withTx } from '../../lib/db.js';
import { HttpError, asyncHandler, parseBody } from '../../middleware/errors.js';
import { authRequired } from '../../middleware/auth.js';
import { accountBusinesses, accountMemberships, isManagerRole } from '../../lib/account.js';
import { passwordMatches } from '../../lib/password.js';
import { INDUSTRIES } from '../../lib/settings.js';
import { isolationEnforced } from '../../lib/isolation.js';
import { clubDayRange } from '../../lib/period.js';
import { todayInClubTz } from '../../lib/clock.js';
import { getOpenShift } from '../../lib/shift.js';
import { config } from '../../config.js';
import { coreNumbers, outstandingDebts, type CoreNumbers } from '../reports/service.js';
import { completeLogin } from '../auth/routes.js';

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

const MAX_FAILED = 5;
const LOCK_MINUTES = 15;

const linkLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Слишком много попыток. Подождите 15 минут.', code: 'RATE_LIMIT' },
});

const checksOf = (c: CoreNumbers) => c.sessionsCount + c.visitsCount + c.standaloneSalesCount;

function brief(c: CoreNumbers) {
  const checks = checksOf(c);
  return {
    revenue: c.revenue,
    netProfit: c.netProfit,
    expenses: c.expenses,
    cashNet: c.cash.net,
    cardNet: c.card.net,
    checks,
    avgCheck: checks > 0 ? Math.round(c.revenue / checks) : 0,
  };
}
type Brief = ReturnType<typeof brief>;

const sum = (list: Brief[]): Brief => {
  const t = list.reduce(
    (a, b) => ({
      revenue: a.revenue + b.revenue,
      netProfit: a.netProfit + b.netProfit,
      expenses: a.expenses + b.expenses,
      cashNet: a.cashNet + b.cashNet,
      cardNet: a.cardNet + b.cardNet,
      checks: a.checks + b.checks,
      avgCheck: 0,
    }),
    { revenue: 0, netProfit: 0, expenses: 0, cashNet: 0, cardNet: 0, checks: 0, avgCheck: 0 },
  );
  return { ...t, avgCheck: t.checks > 0 ? Math.round(t.revenue / t.checks) : 0 };
};

// «Все мои бизнесы»: цифры каждого бизнеса за период и прошлый такой же период, плюс итог
accountRouter.get(
  '/overview',
  asyncHandler(async (req, res) => {
    const from = typeof req.query.from === 'string' ? req.query.from : todayInClubTz();
    const to = typeof req.query.to === 'string' ? req.query.to : from;
    // Сводка — по бизнесам, где человек управляет
    const members = (await accountMemberships(req.user!.id)).filter((m) => m.isActive && (m.memberId === req.user!.id || isManagerRole(m.role)));
    const businesses = [];
    // По очереди: у каждого бизнеса своё соединение в его контексте
    for (const m of members) {
      const base = { clubId: m.clubId, name: m.name, industry: m.industry, role: m.role, blocked: m.blocked, current: m.clubId === req.user!.clubId };
      if (m.blocked || !m.canReports) {
        businesses.push({ ...base, numbers: null, previous: null, shiftOpen: null, debts: null });
        continue;
      }
      const data = await withClubContext(
        m.clubId,
        async () => {
          const range = await clubDayRange(pool, from, to);
          const len = range.to.getTime() - range.from.getTime();
          const prevRange = { from: new Date(range.from.getTime() - len), to: range.from };
          const [cur, prev, shift, debts] = await Promise.all([
            coreNumbers(pool, { kind: 'range', ...range }),
            coreNumbers(pool, { kind: 'range', ...prevRange }),
            m.modules.includes('shifts') ? getOpenShift(pool) : Promise.resolve(undefined),
            m.modules.includes('debts') ? outstandingDebts(pool) : Promise.resolve(null),
          ]);
          return {
            numbers: brief(cur),
            previous: brief(prev),
            shiftOpen: shift === undefined ? null : !!shift,
            debts: debts ? debts.total : null,
          };
        },
        m.memberId,
      );
      businesses.push({ ...base, ...data });
    }
    const counted = businesses.filter((b) => b.numbers);
    res.json({
      from,
      to,
      businesses,
      total: counted.length ? { numbers: sum(counted.map((b) => b.numbers!)), previous: sum(counted.map((b) => b.previous!)) } : null,
    });
  }),
);

// Новый бизнес (другая отрасль или филиал): владелец создаёт его сам и сразу в него переходит
accountRouter.post(
  '/businesses',
  asyncHandler(async (req, res) => {
    const u = req.user!;
    if (u.role !== 'owner') throw new HttpError(403, 'Новый бизнес добавляет владелец', 'FORBIDDEN');
    const b = parseBody(
      z.object({
        name: z.string().trim().min(1, 'Укажите название').max(60),
        industry: z.enum(INDUSTRIES, { message: 'Выберите вид бизнеса' }),
      }),
      req.body,
    );
    // Без изоляции на уровне базы новый бизнес видел бы данные других — не создаём
    if (config.isProd && !(await isolationEnforced())) {
      throw new HttpError(503, 'Роль базы данных обходит изоляцию — новые бизнесы отключены', 'ISOLATION_OFF');
    }
    await asSystem(async () => {
      const memberId = await withTx(async (client) => {
        const acc = await client.query<{ username: string; full_name: string }>(
          'SELECT username, full_name FROM users WHERE id = $1 FOR UPDATE',
          [u.accountId],
        );
        const count = await client.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM users WHERE COALESCE(account_id, id) = $1', [u.accountId]);
        if (count.rows[0].n >= 20) throw new HttpError(400, 'В одном аккаунте — до 20 бизнесов', 'LIMIT');
        const c = await client.query<{ id: number }>('INSERT INTO clubs (name) VALUES ($1) RETURNING id', [b.name]);
        const clubId = c.rows[0].id;
        // Бизнес, который владелец заводит сам, обычно и ведёт сам — работа за кассой сразу включена (можно выключить)
        await client.query('INSERT INTO business_settings (id, club_id, name, industry, owner_works) VALUES ($1, $1, $2, $3, TRUE)', [clubId, b.name, b.industry]);
        const o = await client.query<{ id: number }>(
          `INSERT INTO users (club_id, account_id, username, password_hash, full_name, role, discount_limit_pct)
           VALUES ($1, $2, $3, NULL, $4, 'owner', 100) RETURNING id`,
          [clubId, u.accountId, acc.rows[0].username, acc.rows[0].full_name || u.fullName],
        );
        await client.query(
          `INSERT INTO audit_log (club_id, user_id, action, entity, entity_id, new_value)
           VALUES ($1, $2, 'account.business_create', 'club', $1, $3)`,
          [clubId, o.rows[0].id, JSON.stringify({ name: b.name, industry: b.industry, fromClub: u.clubName })],
        );
        return o.rows[0].id;
      });
      await completeLogin(res.status(201), memberId);
    });
  }),
);

// Подключить другой вход: раньше на второй бизнес был свой логин — теперь он открывается этим входом
accountRouter.post(
  '/link',
  linkLimiter,
  asyncHandler(async (req, res) => {
    const u = req.user!;
    // Один вход на несколько бизнесов — только у владельца и администратора; у сотрудника в каждом бизнесе свой логин
    if (!isManagerRole(u.role)) throw new HttpError(403, 'Подключать вход может владелец или администратор', 'FORBIDDEN');
    const b = parseBody(
      z.object({ username: z.string().trim().min(1, 'Введите логин'), password: z.string().min(1, 'Введите пароль') }),
      req.body,
      'Введите логин и пароль другого входа',
    );
    const result = await asSystem(() =>
      withTx(async (client) => {
        const { rows } = await client.query<{
          id: number;
          password_hash: string;
          role: string;
          failed_logins: number;
          locked_until: Date | null;
        }>(
          `SELECT id, password_hash, role, failed_logins, locked_until FROM users
           WHERE LOWER(username) = LOWER($1) AND account_id IS NULL FOR UPDATE`,
          [b.username],
        );
        const other = rows[0];
        if (other?.locked_until && new Date(other.locked_until).getTime() > Date.now()) {
          throw new HttpError(429, 'Слишком много неудачных попыток для этого входа. Попробуйте позже.', 'LOCKED');
        }
        if (!(await passwordMatches(other?.password_hash, b.password)) || !other) {
          if (other) {
            const failed = other.failed_logins + 1;
            const lock = failed >= MAX_FAILED;
            await client.query(
              `UPDATE users SET failed_logins = $1,
                      locked_until = CASE WHEN $2 THEN now() + interval '${LOCK_MINUTES} minutes' ELSE NULL END
               WHERE id = $3`,
              [lock ? 0 : failed, lock, other.id],
            );
          }
          return { failed: true as const };
        }
        if (other.id === u.accountId) throw new HttpError(400, 'Это ваш текущий вход', 'SAME_ACCOUNT', 'username');
        if (other.role === 'superadmin') throw new HttpError(400, 'Вход администратора системы подключить нельзя', 'FORBIDDEN', 'username');
        // Подключаемый вход должен быть входом владельца или администратора во всех своих бизнесах
        const staff = await client.query<{ name: string; role: string }>(
          `SELECT c.name, u.role FROM users u JOIN clubs c ON c.id = u.club_id
           WHERE COALESCE(u.account_id, u.id) = $1 AND u.role NOT IN ('owner', 'admin') LIMIT 1`,
          [other.id],
        );
        if (staff.rows[0]) {
          throw new HttpError(400, `В «${staff.rows[0].name}» этот вход — сотрудник, не администратор. У сотрудника в каждом бизнесе отдельный логин`, 'NOT_MANAGER', 'username');
        }
        // В одном бизнесе у человека одна запись: два входа в один бизнес не объединяем
        const clash = await client.query<{ name: string }>(
          `SELECT c.name FROM users a JOIN users b ON b.club_id = a.club_id JOIN clubs c ON c.id = a.club_id
           WHERE COALESCE(a.account_id, a.id) = $1 AND COALESCE(b.account_id, b.id) = $2 LIMIT 1`,
          [u.accountId, other.id],
        );
        if (clash.rows[0]) {
          throw new HttpError(409, `В бизнесе «${clash.rows[0].name}» у вас уже есть вход — объединить нельзя`, 'CLASH', 'username');
        }
        const acc = await client.query<{ username: string }>('SELECT username FROM users WHERE id = $1 FOR UPDATE', [u.accountId]);
        const moved = await client.query<{ id: number; club_id: number; username: string }>(
          `UPDATE users SET account_id = $1, username = $2, password_hash = NULL, last_member_id = NULL,
                  must_change_password = FALSE, failed_logins = 0, locked_until = NULL
           WHERE COALESCE(account_id, id) = $3
           RETURNING id, club_id`,
          [u.accountId, acc.rows[0].username, other.id],
        );
        await client.query(
          `UPDATE refresh_tokens SET revoked_at = now() WHERE revoked_at IS NULL AND user_id = ANY($1::int[])`,
          [moved.rows.map((r) => r.id)],
        );
        for (const r of moved.rows) {
          await client.query(
            `INSERT INTO audit_log (club_id, user_id, action, entity, entity_id, new_value)
             VALUES ($1, $2, 'account.link', 'user', $2, $3)`,
            [r.club_id, r.id, JSON.stringify({ oldLogin: b.username, login: acc.rows[0].username })],
          );
        }
        return { failed: false as const, count: moved.rows.length };
      }),
    );
    // Счётчик неудач должен сохраниться — поэтому ошибка после транзакции
    if (result.failed) throw new HttpError(400, 'Неверный логин или пароль другого входа', 'BAD_CREDENTIALS', 'password');
    res.json({ linked: result.count, businesses: await accountBusinesses(u.id) });
  }),
);
