import { z } from 'zod';
import { customerRefSchema } from '../../core/lib/customers.js';
import { settlementSchema } from '../../core/lib/settlement.js';
import { EXPERTISE_STATUSES } from './expertise.types.js';

const text = (max: number) => z.string().trim().max(max);
const money = z.number().int().min(0, 'Сумма не может быть отрицательной').max(1_000_000_000, 'Слишком большая сумма');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата — ГГГГ-ММ-ДД');

export const caseSchema = customerRefSchema.extend({
  number: text(40).default(''),
  receivedOn: date,
  carModel: text(120).min(1, 'Укажите автомобиль'),
  carYear: z.number().int().min(1950, 'Год — от 1950').max(2100, 'Год — до 2100').nullable().default(null),
  plate: text(20).transform((v) => v.toUpperCase().replace(/\s+/g, '')).default(''),
  vin: text(17).transform((v) => v.toUpperCase()).refine((v) => v === '' || /^[A-HJ-NPR-Z0-9]{17}$/.test(v), 'VIN — 17 знаков, латиница и цифры без I, O, Q').default(''),
  mileage: z.number().int().min(0, 'Пробег не может быть отрицательным').max(5_000_000).nullable().default(null),
  ownerName: text(120).default(''),
  purpose: text(120).default(''),
  note: text(500).default(''),
  expertId: z.number().int().positive().nullable().default(null),
  fee: money,
});

export const statusSchema = z.object({ status: z.enum(EXPERTISE_STATUSES) });

export const listQuery = z.object({
  status: z.enum(EXPERTISE_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
});

/** Оплата части или всей суммы: наличные, карта, онлайн; остаток — в долг (если включён модуль «Долги») */
export const payCaseSchema = settlementSchema.extend({
  amount: money.refine((v) => v > 0, 'Укажите сумму оплаты'),
});
