import { z } from 'zod';

const itemSchema = z.object({
  productId: z.number().int(),
  qty: z.number().int().min(1).max(999),
});

export const createOrderSchema = z.object({
  customerName: z.string().trim().max(80).optional().default(''),
  phone: z.string().max(30).optional().default(''),
  items: z.array(itemSchema).min(1, 'Добавьте товар').max(30),
  fulfillment: z.enum(['pickup', 'delivery']).optional().default('pickup'),
  address: z.string().trim().max(200).optional().default(''),
  note: z.string().trim().max(300).optional().default(''),
});
export type CreateOrderInput = z.infer<typeof createOrderSchema>;

const payOrderSchema = z.object({ method: z.enum(['cash', 'card']) });
export type PayOrderInput = z.infer<typeof payOrderSchema>;

const cancelOrderSchema = z.object({ reason: z.string().trim().max(200).optional().default('') });
export type CancelOrderInput = z.infer<typeof cancelOrderSchema>;

/** Заказы из Telegram-бота: принимает ли их бизнес */
export const shopOnlineSettingsSchema = z.object({ onlineOrders: z.boolean() });
export type ShopOnlineSettingsInput = z.infer<typeof shopOnlineSettingsSchema>;

const id = z.number().int().positive();

/** Оплатить заказ номер id */
export const payOrderInputSchema = payOrderSchema.extend({ id });
/** Отменить заказ номер id */
export const cancelOrderInputSchema = cancelOrderSchema.extend({ id });
