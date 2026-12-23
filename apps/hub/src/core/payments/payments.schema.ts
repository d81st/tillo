import { z } from 'zod';

const fieldValues = z.record(z.string().max(40), z.string().trim().max(300)).optional().default({});

/** Подключение провайдера: открытые поля и ключи (пустой ключ — оставить сохранённый) */
export const integrationSaveSchema = z.object({
  provider: z.string().regex(/^[a-z]{2,20}$/, 'Выберите провайдера'),
  settings: fieldValues,
  secrets: fieldValues,
  isActive: z.boolean().optional().default(true),
});
export type IntegrationSaveInput = z.infer<typeof integrationSaveSchema>;

export const integrationKindSchema = z.enum(['online', 'fiscal']);

const ONLINE_PURPOSES = ['sale', 'session', 'visit', 'stay', 'order', 'membership', 'tournament', 'other'] as const;

/** Заявка на оплату по QR: сумма — та, что кассир показал гостю */
export const createOnlineSchema = z.object({
  amount: z.number().int().min(1000, 'Онлайн — от 1 000 сум').max(100_000_000, 'Слишком большая сумма'),
  purpose: z.enum(ONLINE_PURPOSES).optional().default('other'),
  description: z.string().trim().max(200).optional().default(''),
  saleId: z.number().int().positive().optional(),
  /** За что платят: дело отрасли (session, visit, hotel_stay …) */
  ref: z.object({ type: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/), id: z.number().int().positive() }).optional(),
});
export type CreateOnlineInput = z.infer<typeof createOnlineSchema>;

export const onlineListSchema = z.object({
  state: z.enum(['all', 'unused']).optional().default('all'),
});

export const fiscalListSchema = z.object({
  status: z.enum(['all', 'pending', 'done', 'failed', 'cancelled']).optional().default('all'),
});

/** Деньги вернули гостю: чем и когда — для журнала */
export const onlineRefundedSchema = z.object({ id: z.number().int().positive(), note: z.string().trim().max(200).optional().default('') });
