import { z } from 'zod';
import { dateQuery } from './cafe.reservations.schema.js';

/** Период отчёта по официантам — дни бизнеса */
export const waitersSchema = z.object({ from: dateQuery, to: dateQuery });

/** Выдать чаевые официанту из кассы смены */
export const payoutSchema = z.object({ userId: z.number().int().positive(), amount: z.number().int().min(1, 'Сумма — больше нуля').max(100_000_000) });
