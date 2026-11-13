import { z } from 'zod';
import { settlementSchema } from '../../core/settlement.js';
import { loyaltyInputSchema } from '../../core/loyalty.js';

export const createSchema = z
  .object({
    items: z
      // qty — штуки (до 99) или граммы для товара на вес (до 100 кг)
      .array(z.object({ productId: z.number().int(), qty: z.number().int().min(1).max(100_000) }))
      .min(1, 'Корзина пуста'),
    // Либо оплата сразу (settlement), либо привязка к активной сессии (оплатят при закрытии)
    sessionId: z.number().int().optional(),
    // Салон: товар в чек визита — оплатят вместе с услугами
    visitId: z.number().int().optional(),
    settlement: settlementSchema.optional(),
    paymentMethod: z.enum(['cash', 'card', 'transfer']).optional(), // совместимость со старым клиентом
    note: z.string().max(300).optional().default(''),
    /** Бонусы покупателя: начисление за оплату и списание части чека (только при оплате сразу) */
    loyalty: loyaltyInputSchema.optional(),
  })
  .refine((d) => !!(d.sessionId || d.visitId) !== !!(d.settlement || d.paymentMethod) && !(d.sessionId && d.visitId), {
    message: 'Выберите оплату или точку (что-то одно)',
    path: ['sessionId'],
  });
