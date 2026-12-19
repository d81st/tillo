import { z } from 'zod';

export const setItemStatusSchema = z.object({ status: z.enum(['cooking', 'ready', 'served']) });

/** Статус позиции номер itemId */
export const itemStatusInputSchema = setItemStatusSchema.extend({ itemId: z.number().int().positive() });
