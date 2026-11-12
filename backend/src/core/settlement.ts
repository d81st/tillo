import { z } from 'zod';
import { HttpError } from '../middleware/errors.js';
import type { AuthUser } from '../middleware/auth.js';
import { can } from '../middleware/auth.js';
import type { Db } from './db.js';
import { customerRefSchema, resolveCustomer } from './customers.js';
import { assertCanLend, resolveDueDate } from './credit.js';

/**
 * Расчёт с клиентом: одна или несколько частей оплаты (наличные/карта) + остаток в долг.
 * Сумма частей + долг обязана точно совпасть с суммой к оплате — иначе касса не сойдётся.
 */
export const paymentPartSchema = z.object({
  method: z.enum(['cash', 'card']),
  amount: z.number().int().positive('Сумма оплаты должна быть больше нуля'),
});

export const debtInputSchema = customerRefSchema.extend({
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reason: z.string().max(200).optional(),
  /** Причина, если администратор превышает лимит или пишет долг клиенту из стоп-листа */
  overrideReason: z.string().max(200).optional(),
});

export const settlementSchema = z.object({
  payments: z.array(paymentPartSchema).max(4).default([]),
  debt: debtInputSchema.optional(),
});
export type Settlement = z.infer<typeof settlementSchema>;

export type MethodLabel = 'cash' | 'card' | 'debt' | 'mixed' | 'membership';

export interface SettleArgs {
  due: number;
  settlement: Settlement;
  source: 'session' | 'sale' | 'visit' | 'stay' | 'membership' | 'tournament';
  kind?: 'payment' | 'prepaid';
  /** Продажа абонемента: к какому абоненту клиента относится оплата */
  membershipId?: number | null;
  /** Взнос за участие в турнире */
  tournamentId?: number | null;
  /** Продажа абонемента салона */
  salonPassId?: number | null;
  /** Продажа подарочного сертификата салона */
  salonGiftId?: number | null;
  sessionId?: number | null;
  saleId?: number | null;
  visitId?: number | null;
  user: AuthUser;
  shiftId: number | null;
  debtReason: string;
  at?: Date;
}

export interface SettleResult {
  label: MethodLabel;
  paid: number;
  debtAmount: number;
  debtId: number | null;
  customerId: number | null;
}

export function methodLabel(parts: Array<{ method: string; amount: number }>, debtAmount: number): MethodLabel {
  const methods = new Set(parts.filter((p) => p.amount > 0).map((p) => p.method));
  if (debtAmount > 0) methods.add('debt');
  if (methods.size === 0) return 'cash';
  if (methods.size > 1) return 'mixed';
  return [...methods][0] as MethodLabel;
}

export async function settle(db: Db, a: SettleArgs): Promise<SettleResult> {
  const parts = a.settlement.payments;
  const paid = parts.reduce((s, p) => s + p.amount, 0);
  if (paid > a.due) {
    throw new HttpError(400, `Оплата (${paid}) больше суммы к оплате (${a.due})`, 'VALIDATION', 'payments');
  }
  const debtAmount = a.due - paid;
  let debtId: number | null = null;
  let customerId: number | null = null;

  if (debtAmount > 0) {
    if (!a.settlement.debt) {
      throw new HttpError(
        400,
        `Не хватает ${debtAmount} сум: добавьте оплату или оформите долг`,
        'UNDERPAID',
        'payments',
      );
    }
    if (!a.user.modules.includes('debts')) {
      throw new HttpError(403, 'Модуль «Долги» выключен — оплата в долг недоступна', 'MODULE_OFF', 'debt');
    }
    if (!can(a.user, 'debts.manage')) {
      throw new HttpError(403, 'Нет права оформлять долг', 'FORBIDDEN', 'debt');
    }
    customerId = await resolveCustomer(db, a.settlement.debt);
    const credit = await assertCanLend(db, a.user, customerId!, debtAmount, a.settlement.debt.overrideReason);
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO debts (customer_id, amount, reason, due_date, source, session_id, sale_id, shift_id, created_by, created_at, visit_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        customerId,
        debtAmount,
        a.settlement.debt.reason?.trim() || a.debtReason,
        resolveDueDate(a.user, credit.termDays, a.settlement.debt.dueDate),
        a.source,
        a.sessionId ?? null,
        a.saleId ?? null,
        a.shiftId,
        a.user.id,
        a.at ?? new Date(),
        a.visitId ?? null,
      ],
    );
    debtId = rows[0].id;
  }

  for (const p of parts) {
    await db.query(
      `INSERT INTO payments (created_at, created_by, shift_id, method, amount, source, kind, session_id, sale_id, visit_id, membership_id, tournament_id, salon_pass_id, salon_gift_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
      [a.at ?? new Date(), a.user.id, a.shiftId, p.method, p.amount, a.source, a.kind ?? 'payment', a.sessionId ?? null, a.saleId ?? null, a.visitId ?? null, a.membershipId ?? null, a.tournamentId ?? null, a.salonPassId ?? null, a.salonGiftId ?? null],
    );
  }

  return { label: methodLabel(parts, debtAmount), paid, debtAmount, debtId, customerId };
}
