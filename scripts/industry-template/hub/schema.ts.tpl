import { z } from 'zod';
import { customerRefSchema } from '../../core/lib/customers.js';
import { settlementSchema } from '../../core/lib/settlement.js';
import { __UPPER___STATUSES } from './__KEY__.types.js';

const text = (max: number) => z.string().trim().max(max);
const money = z.number().int().min(0, 'Сумма не может быть отрицательной').max(1_000_000_000, 'Слишком большая сумма');

export const itemSchema = customerRefSchema.extend({
  title: text(120).min(1, 'Укажите название'),
  note: text(500).default(''),
  amount: money,
});

export const statusSchema = z.object({ status: z.enum(__UPPER___STATUSES) });

export const listQuery = z.object({
  status: z.enum(__UPPER___STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
});

/** Оплата части или всей суммы: наличные, карта, онлайн; остаток — в долг (если включён модуль «Долги») */
export const payItemSchema = settlementSchema.extend({
  amount: money.refine((v) => v > 0, 'Укажите сумму оплаты'),
});
