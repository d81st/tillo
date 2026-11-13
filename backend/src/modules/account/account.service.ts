import { asSystem, pool, withBusinessContext } from '../../db/pool.js';
import { withTx } from '../../core/db.js';
import { HttpError } from '../../middleware/errors.js';
import { accountBusinesses, accountMemberships, isManagerRole } from '../../core/account.js';
import { passwordMatches } from '../../core/password.js';
import { isolationEnforced } from '../../core/isolation.js';
import { businessDayRange } from '../../core/period.js';
import { getOpenShift } from '../../core/shift.js';
import { config } from '../../config.js';
import { coreNumbers, outstandingDebts, type CoreNumbers } from '../reports/index.js';
import { accountGroups } from '../groups/index.js';
import type { AuthUser } from '../../middleware/auth.js';
import type { LinkInput, NewBusinessInput } from './account.schema.js';

const MAX_FAILED = 5;

const LOCK_MINUTES = 15;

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

/** «Все мои бизнесы»: цифры каждого бизнеса за период и прошлый такой же период, плюс итог */
export async function accountOverview(user: AuthUser, from: string, to: string) {
  return overviewFor(user.id, user.businessId, from, to);
}

/** То же для любого сотрудника аккаунта (итоги дня в Telegram — без входа в приложение) */
export async function overviewFor(memberId: number, currentBusinessId: number | null, from: string, to: string) {
  // Сводка — по бизнесам, где человек управляет
  const members = (await accountMemberships(memberId)).filter((m) => m.isActive && (m.memberId === memberId || isManagerRole(m.role)));
  const businesses: Array<{
    businessId: number;
    name: string;
    industry: string;
    role: string;
    blocked: boolean;
    current: boolean;
    numbers: Brief | null;
    previous: Brief | null;
    shiftOpen: boolean | null;
    debts: number | null;
  }> = [];
  // По очереди: у каждого бизнеса своё соединение в его контексте
  for (const m of members) {
    const base = { businessId: m.businessId, name: m.name, industry: m.industry, role: m.role, blocked: m.blocked, current: m.businessId === currentBusinessId };
    if (m.blocked || !m.canReports) {
      businesses.push({ ...base, numbers: null, previous: null, shiftOpen: null, debts: null });
      continue;
    }
    const data = await withBusinessContext(
      m.businessId,
      async () => {
        const range = await businessDayRange(pool, from, to);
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
  // Группы владельца: общий отчёт — итог по бизнесам группы (если цифры видны по всем её бизнесам)
  const groups = (await accountGroups(memberId)).map((g) => {
    const list = businesses.filter((b) => g.businessIds.includes(b.businessId));
    const full = list.length === g.businessIds.length && list.every((b) => b.numbers);
    return {
      id: g.id,
      name: g.name,
      businessIds: g.businessIds,
      total: full ? { numbers: sum(list.map((b) => b.numbers!)), previous: sum(list.map((b) => b.previous!)) } : null,
    };
  });
  return ({
    from,
    to,
    businesses: businesses.map((b) => ({ ...b, groupId: groups.find((g) => g.businessIds.includes(b.businessId))?.id ?? null })),
    groups,
    total: counted.length ? { numbers: sum(counted.map((b) => b.numbers!)), previous: sum(counted.map((b) => b.previous!)) } : null,
  });
}

// Новый бизнес (другая отрасль или филиал): владелец создаёт его сам и сразу в него переходит

/** Новый бизнес: владелец создаёт его сам; возвращает его запись в новом бизнесе */
export async function createBusiness(u: AuthUser, b: NewBusinessInput): Promise<number> {
  // Без изоляции на уровне базы новый бизнес видел бы данные других — не создаём
  if (config.isProd && !(await isolationEnforced())) {
    throw new HttpError(503, 'Роль базы данных обходит изоляцию — новые бизнесы отключены', 'ISOLATION_OFF');
  }
  const memberId = await asSystem(async () => {
    return withTx(async (client) => {
      const acc = await client.query<{ username: string; full_name: string }>(
        'SELECT username, full_name FROM users WHERE id = $1 FOR UPDATE',
        [u.accountId],
      );
      const count = await client.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM users WHERE COALESCE(account_id, id) = $1', [u.accountId]);
      if (count.rows[0].n >= 20) throw new HttpError(400, 'В одном аккаунте — до 20 бизнесов', 'LIMIT');
      const c = await client.query<{ id: number }>('INSERT INTO businesses (name) VALUES ($1) RETURNING id', [b.name]);
      const businessId = c.rows[0].id;
      await client.query('INSERT INTO business_settings (id, business_id, name, industry) VALUES ($1, $1, $2, $3)', [businessId, b.name, b.industry]);
      const o = await client.query<{ id: number }>(
        `INSERT INTO users (business_id, account_id, username, password_hash, full_name, role, discount_limit_pct)
         VALUES ($1, $2, $3, NULL, $4, 'owner', 100) RETURNING id`,
        [businessId, u.accountId, acc.rows[0].username, acc.rows[0].full_name || u.fullName],
      );
      await client.query(
        `INSERT INTO audit_log (business_id, user_id, action, entity, entity_id, new_value)
         VALUES ($1, $2, 'account.business_create', 'business', $1, $3)`,
        [businessId, o.rows[0].id, JSON.stringify({ name: b.name, industry: b.industry, fromBusiness: u.businessName })],
      );
      return o.rows[0].id;
    });
  });
  return memberId;
}

// Подключить другой вход: раньше на второй бизнес был свой логин — теперь он открывается этим входом

/** Подключить другой вход: его бизнесы открываются этим входом */
export async function linkAccount(u: AuthUser, b: LinkInput) {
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
        `SELECT c.name, u.role FROM users u JOIN businesses c ON c.id = u.business_id
         WHERE COALESCE(u.account_id, u.id) = $1 AND u.role NOT IN ('owner', 'admin') LIMIT 1`,
        [other.id],
      );
      if (staff.rows[0]) {
        throw new HttpError(400, `В «${staff.rows[0].name}» этот вход — сотрудник, не администратор. У сотрудника в каждом бизнесе отдельный логин`, 'NOT_MANAGER', 'username');
      }
      // В одном бизнесе у человека одна запись: два входа в один бизнес не объединяем
      const clash = await client.query<{ name: string }>(
        `SELECT c.name FROM users a JOIN users b ON b.business_id = a.business_id JOIN businesses c ON c.id = a.business_id
         WHERE COALESCE(a.account_id, a.id) = $1 AND COALESCE(b.account_id, b.id) = $2 LIMIT 1`,
        [u.accountId, other.id],
      );
      if (clash.rows[0]) {
        throw new HttpError(409, `В бизнесе «${clash.rows[0].name}» у вас уже есть вход — объединить нельзя`, 'CLASH', 'username');
      }
      const acc = await client.query<{ username: string }>('SELECT username FROM users WHERE id = $1 FOR UPDATE', [u.accountId]);
      const moved = await client.query<{ id: number; business_id: number; username: string }>(
        `UPDATE users SET account_id = $1, username = $2, password_hash = NULL, last_member_id = NULL,
                must_change_password = FALSE, failed_logins = 0, locked_until = NULL
         WHERE COALESCE(account_id, id) = $3
         RETURNING id, business_id`,
        [u.accountId, acc.rows[0].username, other.id],
      );
      await client.query(
        `UPDATE refresh_tokens SET revoked_at = now() WHERE revoked_at IS NULL AND user_id = ANY($1::int[])`,
        [moved.rows.map((r) => r.id)],
      );
      for (const r of moved.rows) {
        await client.query(
          `INSERT INTO audit_log (business_id, user_id, action, entity, entity_id, new_value)
           VALUES ($1, $2, 'account.link', 'user', $2, $3)`,
          [r.business_id, r.id, JSON.stringify({ oldLogin: b.username, login: acc.rows[0].username })],
        );
      }
      return { failed: false as const, count: moved.rows.length };
    }),
  );
  // Счётчик неудач должен сохраниться — поэтому ошибка после транзакции
  if (result.failed) throw new HttpError(400, 'Неверный логин или пароль другого входа', 'BAD_CREDENTIALS', 'password');
  return ({ linked: result.count, businesses: await accountBusinesses(u.id) });
}
