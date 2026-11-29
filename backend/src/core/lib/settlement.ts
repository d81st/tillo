import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { can } from '../../middleware/auth.js';
import type { Db } from './db.js';
import { customerRefSchema, resolveCustomer } from './customers.js';
import { assertCanLend, resolveDueDate } from './credit.js';
import { queueSettlementReceipt } from './fiscal.js';

/**
 * Расчёт с клиентом: одна или несколько частей оплаты (наличные/карта/онлайн) + остаток в долг.
 * Сумма частей + долг обязана точно совпасть с суммой к оплате — иначе касса не сойдётся.
 * Онлайн-часть — уже оплаченная заявка по QR (onlinePaymentId): сервер сверяет сумму и проводит её один раз.
 */
export const paymentPartSchema = z
  .object({
    method: z.enum(['cash', 'card', 'online']),
    amount: z.number().int().positive('Сумма оплаты должна быть больше нуля'),
    onlinePaymentId: z.number().int().positive().optional(),
  })
  .refine((p) => p.method !== 'online' || !!p.onlinePaymentId, { message: 'Онлайн-оплата — по номеру заявки', path: ['onlinePaymentId'] });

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

export type MethodLabel = 'cash' | 'card' | 'online' | 'debt' | 'mixed' | 'membership';

export interface SettleArgs {
  due: number;
  settlement: Settlement;
  source: 'session' | 'sale' | 'visit' | 'stay' | 'membership' | 'tournament' | 'tuition';
  kind?: 'payment' | 'prepaid';
  /** Продажа абонемента: к какому абоненту клиента относится оплата */
  membershipId?: number | null;
  /** Взнос за участие в турнире */
  tournamentId?: number | null;
  /** Продажа абонемента салона */
  salonPassId?: number | null;
  /** Продажа подарочного сертификата салона */
  salonGiftId?: number | null;
  /** Оплата обучения: запись ученика в группу учебного центра */
  schoolEnrollmentId?: number | null;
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

/** Онлайн-часть: заявка этого бизнеса, оплачена, ещё не проведена и на ту же сумму */
async function checkOnlinePart(db: Db, id: number, amount: number) {
  const { rows } = await db.query<{ status: string; amount: string; payment_id: number | null }>(
    'SELECT status, amount, payment_id FROM online_payments WHERE id = $1 AND business_id = app_business_id() FOR UPDATE',
    [id],
  );
  const op = rows[0];
  if (!op) throw new HttpError(400, 'Онлайн-оплата не найдена', 'VALIDATION', 'payments');
  if (op.status !== 'paid') throw new HttpError(400, 'Онлайн-оплата ещё не прошла — дождитесь оплаты по QR', 'ONLINE_NOT_PAID', 'payments');
  if (op.payment_id !== null) throw new HttpError(409, 'Эта онлайн-оплата уже проведена', 'ONLINE_USED', 'payments');
  if (Number(op.amount) !== amount) {
    throw new HttpError(400, `Оплачено онлайн ${Number(op.amount).toLocaleString('ru-RU')} сум, а часть расчёта — ${amount.toLocaleString('ru-RU')}`, 'VALIDATION', 'payments');
  }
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
    if (p.method === 'online') await checkOnlinePart(db, p.onlinePaymentId!, p.amount);
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO payments (created_at, created_by, shift_id, method, amount, source, kind, session_id, sale_id, visit_id, membership_id, tournament_id, salon_pass_id, salon_gift_id, school_enrollment_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id`,
      [a.at ?? new Date(), a.user.id, a.shiftId, p.method, p.amount, a.source, a.kind ?? 'payment', a.sessionId ?? null, a.saleId ?? null, a.visitId ?? null, a.membershipId ?? null, a.tournamentId ?? null, a.salonPassId ?? null, a.salonGiftId ?? null, a.schoolEnrollmentId ?? null],
    );
    if (p.method === 'online') await db.query('UPDATE online_payments SET payment_id = $2 WHERE id = $1', [p.onlinePaymentId, rows[0].id]);
  }
  // Деньги приняты — чек в налоговую (если касса подключена); долг пробивается при погашении
  if (paid > 0) {
    await queueSettlementReceipt(db, { source: a.source, parts, saleId: a.saleId, sessionId: a.sessionId, visitId: a.visitId, userId: a.user.id });
  }

  return { label: methodLabel(parts, debtAmount), paid, debtAmount, debtId, customerId };
}
