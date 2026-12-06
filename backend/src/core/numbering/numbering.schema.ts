import { z } from 'zod';
import { RESET_PERIODS, compilePattern } from '../lib/numbering.js';

export const numberingConfigSchema = z.object({
  pattern: z
    .string()
    .trim()
    .superRefine((v, ctx) => {
      try {
        compilePattern(v);
      } catch (e) {
        ctx.addIssue({ code: 'custom', message: (e as Error).message });
      }
    }),
  reset: z.enum(RESET_PERIODS, { message: 'Выберите, когда счёт начинается заново' }),
  strict: z.boolean(),
});

export const nextQuery = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата — ГГГГ-ММ-ДД').optional() });

export const infoQuery = z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата — ГГГГ-ММ-ДД').optional(), exclude: z.coerce.number().int().positive().optional() });
