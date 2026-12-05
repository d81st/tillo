import { HttpError } from '../../middleware/errors.js';
import { isManager, type AuthUser } from '../../middleware/auth.js';
import { config } from '../../config.js';
import { audit } from './audit.js';
import { todayInBusinessTz } from './clock.js';
import { num, type Db } from './db.js';
import { getSettings, type BusinessSettings } from './settings.js';

/**
 * Кредитная история клиента в клубе: как брал и как возвращал.
 * Статус доверия ставит человек; система только подсказывает его по цифрам.
 */
export type TrustStatus = 'reliable' | 'normal' | 'watch' | 'stop';
export const TRUST_STATUSES: TrustStatus[] = ['reliable', 'normal', 'watch', 'stop'];

export interface CreditHistory {
  debtsCount: number;
  totalBorrowed: number;
  closedCount: number;
  onTimeCount: number;
  writtenOffCount: number;
  /** Доля долгов, возвращённых вовремя, среди закрытых; null — закрытых ещё нет */
  onTimeRate: number | null;
  avgDaysToRepay: number | null;
  maxOverdueDays: number;
  currentOverdueDays: number;
  balance: number;
  nextDueDate: string | null;
  suggestedStatus: TrustStatus;
  suggestion: string;
}

/** Срок возврата по умолчанию: сегодня + срок клуба */
export function defaultDueDate(termDays: number): string {
  const d = new Date(`${todayInBusinessTz()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + termDays);
  return d.toISOString().slice(0, 10);
}

function addDays(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/**
 * Срок возврата долга: настоящая дата и не в прошлом. Кассир ставит не дальше срока клуба
 * (иначе долг надолго пропадает из «Позвонить»), администратор и владелец — до года.
 */
export function resolveDueDate(user: AuthUser, termDays: number, requested?: string): string {
  if (!requested) return defaultDueDate(termDays);
  const d = new Date(`${requested}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== requested) {
    throw new HttpError(400, 'Неверная дата возврата', 'VALIDATION', 'dueDate');
  }
  const today = todayInBusinessTz();
  if (requested < today) throw new HttpError(400, 'Срок возврата не может быть в прошлом', 'VALIDATION', 'dueDate');
  if (isManager(user)) {
    if (requested > addDays(today, 365)) throw new HttpError(400, 'Срок возврата — не дальше года', 'VALIDATION', 'dueDate');
  } else if (requested > defaultDueDate(termDays)) {
    throw new HttpError(403, `Срок дольше ${termDays} дн. ставит администратор`, 'DUE_TOO_LONG', 'dueDate');
  }
  return requested;
}

export function effectiveLimit(s: BusinessSettings, c: { trust_status: TrustStatus; credit_limit: string | number | null }): number {
  if (c.credit_limit !== null && c.credit_limit !== undefined) return num(c.credit_limit);
  return c.trust_status === 'reliable' ? s.creditLimitReliable : s.creditLimitNormal;
}

/** Подсказка статуса: только по фактам истории, решает всё равно человек */
export function suggestStatus(h: Omit<CreditHistory, 'suggestedStatus' | 'suggestion'>): { status: TrustStatus; why: string } {
  if (h.writtenOffCount > 0) return { status: 'stop', why: 'Был списанный (невозвращённый) долг' };
  if (h.currentOverdueDays > 60) return { status: 'stop', why: `Просрочка ${h.currentOverdueDays} дн.` };
  if (h.currentOverdueDays > 0) return { status: 'watch', why: `Сейчас просрочка ${h.currentOverdueDays} дн.` };
  if (h.closedCount >= 2 && (h.onTimeRate ?? 1) < 0.5) return { status: 'watch', why: 'Чаще возвращает с опозданием' };
  if (h.closedCount >= 3 && h.onTimeCount === h.closedCount) return { status: 'reliable', why: `Вернул вовремя все ${h.closedCount} долга` };
  if (h.debtsCount === 0) return { status: 'normal', why: 'Долгов ещё не было' };
  return { status: 'normal', why: 'Истории пока мало для вывода' };
}

/** Долги клиентов с оплатами, остатком и сроком (если срок не указан — дата долга + срок клуба) */
export const DEBTS_WITH_DUE = `
  SELECT d.id, d.customer_id, d.amount, d.written_off, d.created_at,
         COALESCE(d.due_date, (d.created_at AT TIME ZONE $1)::date + $2::int) AS due,
         COALESCE(p.paid, 0) AS paid, p.last_paid,
         d.amount - d.written_off - COALESCE(p.paid, 0) AS remaining
  FROM debts d
  LEFT JOIN (SELECT debt_id, SUM(amount) AS paid, MAX(created_at) AS last_paid
             FROM payments WHERE voided_at IS NULL AND debt_id IS NOT NULL GROUP BY debt_id) p ON p.debt_id = d.id
  WHERE d.voided_at IS NULL`;

export async function creditHistories(db: Db, customerIds: number[]): Promise<Map<number, CreditHistory>> {
  const out = new Map<number, CreditHistory>();
  if (!customerIds.length) return out;
  const s = await getSettings(db);
  const { rows } = await db.query(
    `SELECT x.customer_id,
            COUNT(*)::int AS debts_count,
            COALESCE(SUM(x.amount), 0)::bigint AS total_borrowed,
            COUNT(*) FILTER (WHERE x.remaining <= 0)::int AS closed_count,
            COUNT(*) FILTER (WHERE x.remaining <= 0 AND x.written_off = 0
                               AND (x.last_paid AT TIME ZONE $1)::date <= x.due)::int AS on_time,
            COUNT(*) FILTER (WHERE x.written_off > 0)::int AS written_off_count,
            AVG((x.last_paid AT TIME ZONE $1)::date - (x.created_at AT TIME ZONE $1)::date)
              FILTER (WHERE x.remaining <= 0 AND x.written_off = 0 AND x.last_paid IS NOT NULL) AS avg_days,
            COALESCE(MAX(GREATEST(0, CASE WHEN x.remaining > 0 THEN $3::date - x.due
                                          ELSE (x.last_paid AT TIME ZONE $1)::date - x.due END)), 0)::int AS max_overdue,
            COALESCE(MAX(GREATEST(0, $3::date - x.due)) FILTER (WHERE x.remaining > 0), 0)::int AS current_overdue,
            COALESCE(SUM(GREATEST(x.remaining, 0)), 0)::bigint AS balance,
            MIN(x.due) FILTER (WHERE x.remaining > 0) AS next_due
     FROM (${DEBTS_WITH_DUE}) x
     WHERE x.customer_id = ANY($4::int[])
     GROUP BY x.customer_id`,
    [config.businessTimezone, s.debtTermDays, todayInBusinessTz(), customerIds],
  );
  for (const id of customerIds) {
    const r = rows.find((x) => x.customer_id === id);
    const closed = r?.closed_count ?? 0;
    const base = {
      debtsCount: r?.debts_count ?? 0,
      totalBorrowed: num(r?.total_borrowed),
      closedCount: closed,
      onTimeCount: r?.on_time ?? 0,
      writtenOffCount: r?.written_off_count ?? 0,
      onTimeRate: closed > 0 ? (r?.on_time ?? 0) / closed : null,
      avgDaysToRepay: r?.avg_days === null || r?.avg_days === undefined ? null : Math.round(Number(r.avg_days) * 10) / 10,
      maxOverdueDays: r?.max_overdue ?? 0,
      currentOverdueDays: r?.current_overdue ?? 0,
      balance: num(r?.balance),
      nextDueDate: r?.next_due ? String(r.next_due instanceof Date ? r.next_due.toISOString().slice(0, 10) : r.next_due).slice(0, 10) : null,
    };
    const sug = suggestStatus(base);
    out.set(id, { ...base, suggestedStatus: sug.status, suggestion: sug.why });
  }
  return out;
}

export async function creditHistory(db: Db, customerId: number): Promise<CreditHistory> {
  return (await creditHistories(db, [customerId])).get(customerId)!;
}

/**
 * Можно ли записать клиенту ещё amount в долг.
 * Стоп-лист и превышение лимита — кассиру нельзя; администратор и владелец могут,
 * но только с причиной (она уходит в аудит). «Под наблюдением» — долг только через администратора.
 */
/**
 * Дополнительное условие записи в долг от другой части ядра (баллы доверия). Сам модуль подключает проверку при
 * запуске: здесь о нём ничего не знаем. Бросает HttpError, если долг нельзя; причину исключения обрабатывает сам.
 */
export type LendGuard = (db: Db, user: AuthUser, customerId: number, overrideReason?: string) => Promise<void>;
const lendGuards: LendGuard[] = [];
export function registerLendGuard(g: LendGuard): void {
  lendGuards.push(g);
}

export async function assertCanLend(db: Db, user: AuthUser, customerId: number, amount: number, overrideReason?: string) {
  const { rows } = await db.query<{ name: string; trust_status: TrustStatus; credit_limit: string | null }>(
    'SELECT name, trust_status, credit_limit FROM customers WHERE id = $1 FOR UPDATE',
    [customerId],
  );
  const c = rows[0];
  if (!c) throw new HttpError(400, 'Клиент не найден', 'VALIDATION', 'customerId');
  const s = await getSettings(db);
  const history = await creditHistory(db, customerId);
  const limit = effectiveLimit(s, c);
  const manager = isManager(user);
  const reason = (overrideReason ?? '').trim();
  const fmt = (n: number) => `${n.toLocaleString('ru-RU')} сум`;

  if (c.trust_status === 'stop') {
    if (!manager) throw new HttpError(403, `«${c.name}» в стоп-листе — в долг нельзя`, 'DEBT_STOP_LIST', 'debt');
    if (reason.length < 3) {
      throw new HttpError(400, `«${c.name}» в стоп-листе. Укажите причину, чтобы всё равно записать долг`, 'DEBT_STOP_LIST', 'overrideReason');
    }
  }
  for (const g of lendGuards) await g(db, user, customerId, overrideReason);
  if (c.trust_status === 'watch' && !manager) {
    throw new HttpError(403, `«${c.name}» под наблюдением — долг записывает только администратор`, 'DEBT_WATCH', 'debt');
  }
  const over = history.balance + amount > limit;
  if (over) {
    const left = Math.max(0, limit - history.balance);
    const msg = `Лимит «${c.name}» — ${fmt(limit)}, уже должен ${fmt(history.balance)}: можно ещё ${fmt(left)}`;
    if (!manager) throw new HttpError(403, msg, 'DEBT_LIMIT', 'debt');
    if (reason.length < 3) throw new HttpError(400, `${msg}. Укажите причину, чтобы превысить лимит`, 'DEBT_LIMIT', 'overrideReason');
  }
  if ((c.trust_status === 'stop' || over) && reason.length >= 3) {
    await audit(
      db,
      user.id,
      'debt.limit_override',
      'customer',
      customerId,
      { status: c.trust_status, limit, balance: history.balance },
      { amount },
      reason,
    );
  }
  return { limit, balance: history.balance, termDays: s.debtTermDays };
}

/** Сколько клиентов пора обзвонить: срок возврата наступил или прошёл */
export async function dueCustomersCount(db: Db): Promise<number> {
  const s = await getSettings(db);
  const { rows } = await db.query<{ n: number }>(
    `SELECT COUNT(*)::int AS n FROM (
       SELECT x.customer_id FROM (${DEBTS_WITH_DUE}) x
       WHERE x.remaining > 0 GROUP BY x.customer_id HAVING MIN(x.due) <= $3::date
     ) t`,
    [config.businessTimezone, s.debtTermDays, todayInBusinessTz()],
  );
  return rows[0]?.n ?? 0;
}
