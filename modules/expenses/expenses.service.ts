import { audit, businessDayRange, getOpenShift, HttpError, num, pool, query, todayInBusinessTz } from '@hub/kit';
import type { createExpenseSchema, ExpenseFilter } from './expenses.schema.js';
import type { ExpenseCategory, ExpenseList, ExpensePayMethod } from './expenses.types.js';
import type { z } from 'zod';

/** Работа «Расходов» с базой: только сервер (вызывают серверные функции expenses.server.ts) */

/** Расходы за период или смену: строки, итог и разбивка по категориям и способам оплаты */
export async function listExpenses(f: ExpenseFilter): Promise<ExpenseList> {
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  const conds = ['e.deleted_at IS NULL'];
  if (f.shiftId) {
    conds.push(`e.shift_id = ${p(f.shiftId)}`);
  } else {
    const from = f.from ?? todayInBusinessTz();
    const r = await businessDayRange(pool, from, f.to ?? from);
    conds.push(`e.created_at >= ${p(r.from)} AND e.created_at < ${p(r.to)}`);
  }
  if (f.category) conds.push(`e.category = ${p(f.category)}`);
  if (f.method) conds.push(`e.payment_method = ${p(f.method)}`);
  const where = conds.join(' AND ');
  const [rows, byCat] = await Promise.all([
    query<{ id: number; amount: string; category: ExpenseCategory; payment_method: ExpensePayMethod; comment: string; created_at: Date; shift_id: number | null; created_by: string | null }>(
      `SELECT e.id, e.amount, e.category, e.payment_method, e.comment, e.created_at, e.shift_id,
              COALESCE(NULLIF(u.full_name, ''), u.username) AS created_by
       FROM expenses e LEFT JOIN users u ON u.id = e.created_by
       WHERE ${where} ORDER BY e.created_at DESC LIMIT 500`,
      params,
    ),
    query<{ category: ExpenseCategory; payment_method: ExpensePayMethod; total: string }>(
      `SELECT e.category, e.payment_method, COALESCE(SUM(e.amount), 0)::bigint AS total
       FROM expenses e WHERE ${where} GROUP BY 1, 2`,
      params,
    ),
  ]);
  const byCategory: Partial<Record<ExpenseCategory, number>> = {};
  let cash = 0;
  let card = 0;
  for (const r of byCat.rows) {
    byCategory[r.category] = (byCategory[r.category] ?? 0) + num(r.total);
    if (r.payment_method === 'cash') cash += num(r.total);
    else card += num(r.total);
  }
  return {
    rows: rows.rows.map((r) => ({
      id: r.id,
      amount: num(r.amount),
      category: r.category,
      paymentMethod: r.payment_method,
      comment: r.comment,
      createdAt: r.created_at,
      shiftId: r.shift_id,
      createdBy: r.created_by,
    })),
    total: cash + card,
    cash,
    card,
    byCategory: (Object.entries(byCategory) as Array<[ExpenseCategory, number]>)
      .map(([category, total]) => ({ category, total }))
      .sort((a, b) => b.total - a.total),
  };
}

/** Новый расход. Привязка к открытой смене — для сверки кассы; без смены расход идёт только в отчёты */
export async function createExpense(input: z.output<typeof createExpenseSchema>, userId: number): Promise<{ id: number; shiftId: number | null }> {
  const shift = await getOpenShift(pool);
  const { rows } = await query<{ id: number }>(
    `INSERT INTO expenses (amount, category, payment_method, comment, shift_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [input.amount, input.category, input.paymentMethod, input.comment, shift?.id ?? null, userId],
  );
  await audit(pool, userId, 'expense.create', 'expense', rows[0].id, null, input);
  return { id: rows[0].id, shiftId: shift?.id ?? null };
}

/** Удаление мягкое: строка остаётся для аудита. Расход сданной смены не трогаем — касса уже сверена */
export async function deleteExpense(id: number, userId: number): Promise<void> {
  const cur = await query(
    `SELECT e.amount, e.category, e.comment, sh.status AS shift_status
     FROM expenses e LEFT JOIN shifts sh ON sh.id = e.shift_id
     WHERE e.id = $1 AND e.deleted_at IS NULL`,
    [id],
  );
  if (!cur.rows[0]) throw new HttpError(404, 'Расход не найден');
  if (cur.rows[0].shift_status && cur.rows[0].shift_status !== 'open') {
    throw new HttpError(400, 'Расход уже вошёл в сданную смену');
  }
  await query('UPDATE expenses SET deleted_at = now(), deleted_by = $1 WHERE id = $2', [userId, id]);
  await audit(pool, userId, 'expense.delete', 'expense', id, cur.rows[0], null);
}
