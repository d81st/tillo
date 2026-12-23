import type { z } from 'zod';
import { assertShiftNotClosed, audit, businessDayRange, changed, getOpenShift, HttpError, num, pool, query, withTx, type AuthUser, type Db } from '@hub/kit';
import type { entrySchema, staffPaySchema } from './payroll.schema.js';
import type { EntryKind, PayrollEntry, PayrollRow, PayrollView } from './payroll.types.js';

/** Работа «Зарплаты» с базой: только сервер (вызывают серверные функции payroll.server.ts) */

const MONTHS = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const KIND_LABEL: Record<EntryKind, string> = { bonus: 'премия', penalty: 'штраф', advance: 'аванс', payout: 'выплата' };

/** «2026-11» → первое число месяца и границы месяца в часовом поясе бизнеса */
async function monthRange(db: Db, month: string) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const first = `${month}-01`;
  return { period: first, ...(await businessDayRange(db, first, `${month}-${String(last).padStart(2, '0')}`)) };
}

const monthLabel = (month: string) => {
  const [y, m] = month.split('-').map(Number);
  return `${MONTHS[m - 1]} ${y}`;
};

/**
 * Расчёт за месяц: оклад (только у работающих), смены × ставка (смены, которые сотрудник открыл),
 * процент мастера с оплаченных в этом месяце визитов, оплата учителю (процент с оплат обучения его групп
 * или сумма за проведённые занятия), премии и штрафы, минус авансы и выплаты.
 * Владельца в расчёте нет; уволенный попадает, если в этом месяце работал или ему что-то записали.
 */
export async function payroll(month: string, onlyUserId?: number): Promise<PayrollView> {
  const r = await monthRange(pool, month);
  const { rows } = await query<{
    id: number; username: string; full_name: string; role: string; is_active: boolean;
    monthly: string; per_shift: string; shifts: number; visits: number; commission: string; lessons: number;
    bonus: string; penalty: string; advance: string; payout: string;
  }>(
    `WITH s AS (
       SELECT opened_by AS uid, COUNT(*)::int AS n FROM shifts
       WHERE opened_at >= $1 AND opened_at < $2 AND opened_by IS NOT NULL GROUP BY 1
     ), v AS (
       SELECT master_id AS uid, COUNT(*)::int AS n, COALESCE(SUM(commission_amount), 0)::bigint AS c FROM visits
       WHERE status = 'done' AND finished_at >= $1 AND finished_at < $2 AND master_id IS NOT NULL GROUP BY 1
     ), t AS (
       -- Учебный центр: процент с оплат обучения групп учителя (возвраты вычитаются) и плата за проведённые занятия.
       -- Учитель и ставка группы — какими были в этом месяце
       SELECT uid, SUM(c)::bigint AS c, SUM(n)::int AS n FROM (
         SELECT gp.teacher_id AS uid, ROUND(SUM(p.amount) * gp.pay_value / 100.0) AS c, 0 AS n
         FROM payments p JOIN school_enrollments en ON p.ref_type = 'school_enrollment' AND en.id = p.ref_id
         JOIN LATERAL (SELECT h.group_id, h.teacher_id, h.pay_kind, h.pay_value FROM school_group_pay h WHERE h.group_id = en.group_id AND h.month <= $3::date ORDER BY h.month DESC LIMIT 1) gp ON TRUE
         WHERE p.source = 'tuition' AND p.voided_at IS NULL AND p.created_at >= $1 AND p.created_at < $2
           AND gp.pay_kind = 'percent' AND gp.teacher_id IS NOT NULL
         GROUP BY gp.group_id, gp.teacher_id, gp.pay_value
         UNION ALL
         SELECT l.teacher_id, SUM(l.pay), COUNT(*)
         FROM school_lessons l
         WHERE l.lesson_date >= $3::date AND l.lesson_date < ($3::date + interval '1 month') AND l.teacher_id IS NOT NULL
         GROUP BY l.teacher_id
       ) x GROUP BY uid
     ), e AS (
       SELECT user_id AS uid,
              COALESCE(SUM(amount) FILTER (WHERE kind = 'bonus'), 0)::bigint AS bonus,
              COALESCE(SUM(amount) FILTER (WHERE kind = 'penalty'), 0)::bigint AS penalty,
              COALESCE(SUM(amount) FILTER (WHERE kind = 'advance'), 0)::bigint AS advance,
              COALESCE(SUM(amount) FILTER (WHERE kind = 'payout'), 0)::bigint AS payout
       FROM payroll_entries WHERE period = $3 AND voided_at IS NULL GROUP BY 1
     )
     SELECT u.id, u.username, u.full_name, u.role, u.is_active,
            COALESCE(p.monthly, 0) AS monthly, COALESCE(p.per_shift, 0) AS per_shift,
            COALESCE(s.n, 0) AS shifts, COALESCE(v.n, 0) AS visits, COALESCE(v.c, 0) + COALESCE(t.c, 0) AS commission,
            COALESCE(t.n, 0) AS lessons,
            COALESCE(e.bonus, 0) AS bonus, COALESCE(e.penalty, 0) AS penalty, COALESCE(e.advance, 0) AS advance, COALESCE(e.payout, 0) AS payout
     FROM users u
     LEFT JOIN staff_pay p ON p.user_id = u.id
     LEFT JOIN s ON s.uid = u.id
     LEFT JOIN v ON v.uid = u.id
     LEFT JOIN t ON t.uid = u.id
     LEFT JOIN e ON e.uid = u.id
     WHERE u.role NOT IN ('owner', 'superadmin')
       AND ($4::int IS NULL OR u.id = $4)
       AND (u.is_active OR s.n > 0 OR v.n > 0 OR t.c > 0 OR e.uid IS NOT NULL)
     ORDER BY u.is_active DESC, COALESCE(NULLIF(u.full_name, ''), u.username)`,
    [r.from, r.to, r.period, onlyUserId ?? null],
  );
  const entries = await query<{ id: number; user_id: number; kind: EntryKind; amount: string; method: 'cash' | 'card' | null; note: string; created_at: Date; created_by: string | null; voided_at: Date | null }>(
    `SELECT e.id, e.user_id, e.kind, e.amount, e.method, e.note, e.created_at, e.voided_at,
            COALESCE(NULLIF(u.full_name, ''), u.username) AS created_by
     FROM payroll_entries e LEFT JOIN users u ON u.id = e.created_by
     WHERE e.period = $1 AND ($2::int IS NULL OR e.user_id = $2)
     ORDER BY e.created_at`,
    [r.period, onlyUserId ?? null],
  );
  const byUser = new Map<number, PayrollEntry[]>();
  for (const e of entries.rows) {
    const list = byUser.get(e.user_id) ?? [];
    list.push({ id: e.id, kind: e.kind, amount: num(e.amount), method: e.method, note: e.note, createdAt: e.created_at, createdBy: e.created_by, voidedAt: e.voided_at });
    byUser.set(e.user_id, list);
  }
  const out: PayrollRow[] = rows.map((u) => {
    const monthly = num(u.monthly);
    const perShift = num(u.per_shift);
    const shiftsPay = perShift * u.shifts;
    const commission = num(u.commission);
    const bonus = num(u.bonus);
    const penalty = num(u.penalty);
    // Оклад — работающим; уволенному считаем только то, что он реально отработал
    const accrued = (u.is_active ? monthly : 0) + shiftsPay + commission + bonus - penalty;
    const advance = num(u.advance);
    const payout = num(u.payout);
    return {
      userId: u.id,
      name: u.full_name || u.username,
      username: u.username,
      role: u.role,
      isActive: u.is_active,
      monthly,
      perShift,
      shifts: u.shifts,
      shiftsPay,
      commission,
      visits: u.visits,
      lessons: u.lessons,
      bonus,
      penalty,
      accrued,
      advance,
      payout,
      due: accrued - advance - payout,
      entries: byUser.get(u.id) ?? [],
    };
  });
  return {
    month,
    rows: out,
    totals: {
      accrued: out.reduce((s, x) => s + x.accrued, 0),
      paid: out.reduce((s, x) => s + x.advance + x.payout, 0),
      due: out.reduce((s, x) => s + Math.max(0, x.due), 0),
    },
  };
}

async function staffMember(db: Db, userId: number) {
  const { rows } = await db.query<{ id: number; name: string; role: string }>(
    `SELECT id, COALESCE(NULLIF(full_name, ''), username) AS name, role FROM users WHERE id = $1`,
    [userId],
  );
  const u = rows[0];
  if (!u || u.role === 'superadmin') throw new HttpError(404, 'Сотрудник не найден');
  if (u.role === 'owner') throw new HttpError(400, 'Владельцу зарплату здесь не считают', 'VALIDATION', 'userId');
  return u;
}

export async function setStaffPay(userId: number, d: z.infer<typeof staffPaySchema>, actorId: number) {
  return withTx(async (client) => {
    await staffMember(client, userId);
    const old = await client.query<{ monthly: string; per_shift: string }>('SELECT monthly, per_shift FROM staff_pay WHERE user_id = $1', [userId]);
    await client.query(
      `INSERT INTO staff_pay (user_id, monthly, per_shift, updated_by, updated_at) VALUES ($1, $2, $3, $4, now())
       ON CONFLICT (user_id) DO UPDATE SET monthly = EXCLUDED.monthly, per_shift = EXCLUDED.per_shift, updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [userId, d.monthly, d.perShift, actorId],
    );
    const before = old.rows[0] ? { monthly: num(old.rows[0].monthly), perShift: num(old.rows[0].per_shift) } : null;
    await audit(client, actorId, 'payroll.rates', 'user', userId, before, d);
    return { userId, ...d };
  });
}

/**
 * Записать премию, штраф, аванс или выплату. Аванс и выплата — деньги: расход «Зарплата»
 * (наличные — только при открытой смене, из её кассы). Выплатить больше остатка нельзя — для этого есть аванс.
 */
export async function addEntry(d: z.infer<typeof entrySchema>, actor: AuthUser) {
  const money = d.kind === 'advance' || d.kind === 'payout';
  if (money && !d.method) throw new HttpError(400, 'Выберите, чем платите: наличными из кассы или переводом', 'VALIDATION', 'method');
  if ((d.kind === 'bonus' || d.kind === 'penalty') && d.note.length < 2) throw new HttpError(400, `Укажите, за что ${d.kind === 'bonus' ? 'премия' : 'штраф'}`, 'VALIDATION', 'note');
  const id = await withTx(async (client) => {
    const u = await staffMember(client, d.userId);
    if (d.kind === 'payout') {
      // Выплаты одному человеку — по очереди: две одновременно не выдадут остаток дважды
      await client.query(`SELECT pg_advisory_xact_lock(hashtext('payroll'), $1)`, [d.userId]);
      const due = (await payroll(d.month, d.userId)).rows[0]?.due ?? 0;
      if (d.amount > due) throw new HttpError(400, due > 0 ? `К выплате только ${due.toLocaleString('ru-RU')} сум — больше не выплатить (для этого есть аванс)` : 'К выплате ничего нет — оформите аванс', 'OVERPAY', 'amount');
    }
    const { period } = await monthRange(client, d.month);
    let expenseId: number | null = null;
    let shiftId: number | null = null;
    if (money) {
      const shift = await getOpenShift(client, 'money');
      if (d.method === 'cash' && !shift) throw new HttpError(400, 'Смена не открыта — выдать наличные из кассы нельзя. Откройте смену или выплатите переводом.', 'NO_SHIFT', 'method');
      shiftId = shift?.id ?? null;
      const e = await client.query<{ id: number }>(
        `INSERT INTO expenses (amount, category, payment_method, comment, shift_id, created_by)
         VALUES ($1, 'salary', $2, $3, $4, $5) RETURNING id`,
        [d.amount, d.method, `Зарплата: ${u.name}, ${monthLabel(d.month)} (${KIND_LABEL[d.kind]})${d.note ? ` — ${d.note}` : ''}`.slice(0, 200), d.method === 'cash' ? shiftId : null, actor.id],
      );
      // Расходы видят экраны раздела «Расходы» (живые данные)
      changed('expenses');
      expenseId = e.rows[0].id;
    }
    const r = await client.query<{ id: number }>(
      `INSERT INTO payroll_entries (user_id, period, kind, amount, method, expense_id, shift_id, note, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [d.userId, period, d.kind, d.amount, money ? d.method : null, expenseId, d.method === 'cash' ? shiftId : null, d.note, actor.id],
    );
    await audit(client, actor.id, `payroll.${d.kind}`, 'user', d.userId, null, { month: d.month, amount: d.amount, method: d.method ?? null }, d.note);
    return r.rows[0].id;
  });
  return { id, ...(await payroll(d.month, d.userId)).rows[0] };
}

/** Отменить запись: деньги (аванс, выплата) возвращаются в кассу — их расход удаляется, если смена ещё не сдана */
export async function voidEntry(id: number, actorId: number) {
  const month = await withTx(async (client) => {
    const { rows } = await client.query<{ user_id: number; period: string; kind: EntryKind; amount: string; expense_id: number | null; voided_at: Date | null; shift_id: number | null }>(
      `SELECT e.user_id, to_char(e.period, 'YYYY-MM') AS period, e.kind, e.amount, e.expense_id, e.voided_at, x.shift_id
       FROM payroll_entries e LEFT JOIN expenses x ON x.id = e.expense_id
       WHERE e.id = $1 FOR UPDATE OF e`,
      [id],
    );
    const e = rows[0];
    if (!e) throw new HttpError(404, 'Запись не найдена');
    if (e.voided_at) throw new HttpError(409, 'Запись уже отменена', 'VOIDED');
    await assertShiftNotClosed(client, e.shift_id, 'Деньги выданы в сданную смену — отменить нельзя. Запишите штраф или удержание в следующем месяце.');
    if (e.expense_id) {
      await client.query('UPDATE expenses SET deleted_at = now(), deleted_by = $1 WHERE id = $2 AND deleted_at IS NULL', [actorId, e.expense_id]);
      // Расходы видят экраны раздела «Расходы» (живые данные)
      changed('expenses');
    }
    await client.query('UPDATE payroll_entries SET voided_at = now(), voided_by = $1 WHERE id = $2', [actorId, id]);
    await audit(client, actorId, 'payroll.void', 'user', e.user_id, { kind: e.kind, amount: num(e.amount), month: e.period }, null);
    return { month: e.period, userId: e.user_id };
  });
  return (await payroll(month.month, month.userId)).rows[0] ?? null;
}
