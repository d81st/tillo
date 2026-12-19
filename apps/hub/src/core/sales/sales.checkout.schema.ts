import { z } from 'zod';
import { settlementSchema } from '../lib/settlement.js';
import { loyaltyInputSchema } from '../lib/loyalty.js';

/** Чек отрасли, куда кладут товар (оплатят потом вместе с ним): стол клуба, визит салона */
export const saleRefSchema = z.object({
  type: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/),
  id: z.number().int().positive(),
});

export const createSchema = z
  .object({
    items: z
      // qty — штуки (до 99) или граммы для товара на вес (до 100 кг)
      .array(z.object({ productId: z.number().int(), qty: z.number().int().min(1).max(100_000) }))
      .min(1, 'Корзина пуста'),
    // Либо оплата сразу (settlement), либо в чек отрасли (ref) — оплатят вместе с ним
    ref: saleRefSchema.optional(),
    settlement: settlementSchema.optional(),
    paymentMethod: z.enum(['cash', 'card', 'transfer']).optional(), // совместимость со старым клиентом
    note: z.string().max(300).optional().default(''),
    /** Бонусы покупателя: начисление за оплату и списание части чека (только при оплате сразу) */
    loyalty: loyaltyInputSchema.optional(),
  })
  // Старый экран присылает номер чека отрасли отдельным полем (sessionId, visitId) — его разбирает держатель чека
  .passthrough();
