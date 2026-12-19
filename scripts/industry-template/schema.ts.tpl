import { z } from 'zod';
import { customerRefSchema, settlementSchema } from '@hub/kit';
import { __UPPER___STATUSES } from './__KEY__.types.js';

const id = z.number().int().positive();
const text = (max: number) => z.string().trim().max(max);
const money = z.number().int().min(0, 'Сумма не может быть отрицательной').max(1_000_000_000, 'Слишком большая сумма');

/** Новая запись (без id) или изменение */
export const saveItemSchema = customerRefSchema.extend({
  id: id.optional(),
  title: text(120).min(1, 'Укажите название'),
  note: text(500).default(''),
  amount: money,
});
export type ItemInput = Omit<z.infer<typeof saveItemSchema>, 'id'>;

export const statusSchema = z.object({ id, status: z.enum(__UPPER___STATUSES) });

export const listQuery = z.object({
  status: z.enum(__UPPER___STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
});

/** Оплата части или всей суммы: наличные, карта, онлайн; остаток — в долг (если включён модуль «Долги») */
export const payItemSchema = settlementSchema.extend({
  id,
  amount: money.refine((v) => v > 0, 'Укажите сумму оплаты'),
});
