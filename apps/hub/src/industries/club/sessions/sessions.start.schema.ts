import { z } from 'zod';
import { settlementSchema } from '../../../core/lib/settlement.js';

export const limitSchema = z.object({
  mode: z.enum(['unlimited', 'time', 'amount', 'package']).default('unlimited'),
  minutes: z.number().int().optional(),
  amount: z.number().int().optional(),
  packageId: z.number().int().optional(),
});

export const startSchema = limitSchema.extend({
  stationId: z.number().int(),
  playersCount: z.number().int().min(1).max(20).optional(),
  rateKind: z.enum(['standard', 'group']).optional(),
  customerId: z.number().int().positive().optional(),
  customerName: z.string().trim().max(100).optional(),
  customerPhone: z.string().max(30).optional(),
  note: z.string().max(300).optional().default(''),
  prepay: settlementSchema.optional(),
  /** Предоплата частью: внесли сколько смогли (наличными или картой), остаток — при закрытии */
  prepayPartial: z.boolean().optional(),
  /** Старт по брони: клиент пришёл — бронь становится этой сессией */
  bookingId: z.number().int().positive().optional(),
  /**
   * Старт с опозданием: клиенты уже играют столько минут. Время начала считает сервер (сейчас − N),
   * N ограничено настройкой клуба и тем, когда точка освободилась и открылась смена; причина обязательна.
   */
  lateMinutes: z.number().int().min(0).max(120).optional().default(0),
  lateReason: z.string().trim().max(200).optional().default(''),
});

export const quoteSessionSchema = limitSchema.extend({
  stationId: z.number().int(),
  playersCount: z.number().int().min(1).max(20).optional(),
  rateKind: z.enum(['standard', 'group']).optional(),
  lateMinutes: z.number().int().min(0).max(120).optional().default(0),
});
