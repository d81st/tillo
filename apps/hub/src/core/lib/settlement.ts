import { z } from 'zod';
import { HttpError } from '../../middleware/errors.js';
import type { AuthUser } from '../../middleware/auth.js';
import { can } from '../../middleware/auth.js';
import type { Db } from './db.js';
import { customerRefSchema, resolveCustomer } from './customers.js';
import { assertCanLend, resolveDueDate } from './credit.js';
import { queueRefund, queueSettlementReceipt } from './fiscal.js';
import { changed } from '../live/index.js';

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

const debtInputSchema = customerRefSchema.extend({
  dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reason: z.string().max(200).optional(),
  /** Причина, если администратор превышает лимит или пишет долг клиенту из стоп-листа */
  overrideReason: z.string().max(200).optional(),
});

export const settlementSchema = z.object({
  payments: z.array(paymentPartSchema).max(4).default([]),
  debt: debtInputSchema.optional(),
});
type Settlement = z.infer<typeof settlementSchema>;

export type MethodLabel = 'cash' | 'card' | 'online' | 'debt' | 'mixed' | 'membership' | 'certificate';

export interface SettleArgs {
  due: number;
  settlement: Settlement;
  /** Строка журнала оплат: sale и debt — ядро, остальные — отрасли (session, visit, stay, membership, tournament, tuition …) */
  source: string;
  kind?: 'payment' | 'prepaid';
  /** За что платят: дело отрасли (сессия клуба, визит салона, абонемент, взнос, обучение …) — тип и номер */
  ref?: PaymentRef | null;
  saleId?: number | null;
  user: AuthUser;
  shiftId: number | null;
  debtReason: string;
  at?: Date;
}

/** «За что платят»: тип дела отрасли и его номер (payments.ref_type + ref_id, то же в долгах и чеках) */
interface PaymentRef {
  type: string;
  id: number;
}

export interface SettleResult {
  label: MethodLabel;
  paid: number;
  debtAmount: number;
  debtId: number | null;
  customerId: number | null;
}

/** Онлайн-часть: заявка этого бизнеса, оплачена, ещё не проведена и на ту же сумму */
/**
 * Проведена ли оплата по QR в действующем расчёте. Спрашивать только отдельным запросом и ПОСЛЕ замка на заявке: в одном запросе с
 * FOR UPDATE PostgreSQL после ожидания перечитает заявку, а оплаты покажет старые — и вторая касса провела бы те же деньги ещё раз.
 */
export async function onlineUsed(db: Db, id: number): Promise<boolean> {
  const { rows } = await db.query('SELECT 1 FROM online_payments o JOIN payments p ON p.id = o.payment_id AND p.voided_at IS NULL WHERE o.id = $1', [id]);
  return rows.length > 0;
}

async function checkOnlinePart(db: Db, id: number, amount: number) {
  const { rows } = await db.query<{ status: string; amount: string }>(
    'SELECT status, amount FROM online_payments WHERE id = $1 AND business_id = app_business_id() FOR UPDATE',
    [id],
  );
  const op = rows[0];
  if (!op) throw new HttpError(400, 'Онлайн-оплата не найдена', 'VALIDATION', 'payments');
  if (op.status !== 'paid') throw new HttpError(400, 'Онлайн-оплата ещё не прошла — дождитесь оплаты по QR', 'ONLINE_NOT_PAID', 'payments');
  // Расчёт с ней отменили (чек удалён, стол закрывают заново) — деньги гостя по-прежнему у нас, проводим их снова
  if (await onlineUsed(db, id)) throw new HttpError(409, 'Эта онлайн-оплата уже проведена', 'ONLINE_USED', 'payments');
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
    // Долг пишется не из «Должников», а при оплате (касса, кафе, салон…): их экраны должны узнать сразу
    changed('debts');
    changed('customers');
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO debts (customer_id, amount, reason, due_date, source, ref_type, ref_id, sale_id, shift_id, created_by, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        customerId,
        debtAmount,
        a.settlement.debt.reason?.trim() || a.debtReason,
        resolveDueDate(a.user, credit.termDays, a.settlement.debt.dueDate),
        a.source,
        a.ref?.type ?? null,
        a.ref?.id ?? null,
        a.saleId ?? null,
        a.shiftId,
        a.user.id,
        a.at ?? new Date(),
      ],
    );
    debtId = rows[0].id;
  }

  for (const p of parts) {
    if (p.method === 'online') await checkOnlinePart(db, p.onlinePaymentId!, p.amount);
    const { rows } = await db.query<{ id: number }>(
      `INSERT INTO payments (created_at, created_by, shift_id, method, amount, source, kind, ref_type, ref_id, sale_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [a.at ?? new Date(), a.user.id, a.shiftId, p.method, p.amount, a.source, a.kind ?? 'payment', a.ref?.type ?? null, a.ref?.id ?? null, a.saleId ?? null],
    );
    if (p.method === 'online') await db.query('UPDATE online_payments SET payment_id = $2 WHERE id = $1', [p.onlinePaymentId, rows[0].id]);
  }
  // Деньги приняты — чек в налоговую (если касса подключена); долг пробивается при погашении
  if (paid > 0) {
    await queueSettlementReceipt(db, { source: a.source, parts, saleId: a.saleId, ref: a.ref ?? null, userId: a.user.id });
  }

  return { label: methodLabel(parts, debtAmount), paid, debtAmount, debtId, customerId };
}

/**
 * Отдать клиенту деньги из кассы: отрицательная оплата за то же дело и возвратный чек. Все возвраты услуг — только здесь:
 * иначе один из них забудет чек или попадёт в чужую смену.
 */
export async function payBack(
  db: Db,
  a: { amount: number; method: 'cash' | 'card'; source: string; ref?: PaymentRef | null; saleId?: number | null; userId: number; shiftId: number | null; note: string; at?: Date },
): Promise<void> {
  if (a.amount <= 0) return;
  await db.query(
    `INSERT INTO payments (created_at, created_by, shift_id, method, amount, source, kind, ref_type, ref_id, sale_id, note)
     VALUES ($1, $2, $3, $4, $5, $6, 'refund', $7, $8, $9, $10)`,
    [a.at ?? new Date(), a.userId, a.shiftId, a.method, -a.amount, a.source, a.ref?.type ?? null, a.ref?.id ?? null, a.saleId ?? null, a.note],
  );
  await queueRefund(db, { ref: a.ref, saleId: a.saleId, amount: a.amount, method: a.method, userId: a.userId, title: a.note });
}

/** Оплату отменили — сколько вернуть клиенту. online — оплачено по QR: из кассы не отдают, а берут в новый расчёт или возвращают у провайдера */
export interface MoneyBack {
  cash: number;
  card: number;
  online: number;
}

export function moneyBack(voided: Array<{ method: string; amount: string | number }>): MoneyBack {
  const sum = (of: (method: string) => boolean) => voided.filter((p) => of(p.method)).reduce((s, p) => s + Number(p.amount), 0);
  return { cash: sum((m) => m === 'cash'), card: sum((m) => m !== 'cash' && m !== 'online'), online: sum((m) => m === 'online') };
}
