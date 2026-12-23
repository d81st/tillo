import { z } from 'zod';
import { loyaltyInputSchema, settlementSchema } from '@hub/kit';

const customerSchema = z.object({
  customerId: z.number().int().positive().optional(),
  customerName: z.string().trim().max(80).optional(),
  phone: z.string().max(30).optional(),
});

export const createSchema = z
  .object({
    kind: z.enum(['booking', 'queue']),
    masterId: z.number().int().optional(),
    startsAt: z.string().datetime({ offset: true }).optional(),
    serviceIds: z.array(z.number().int()).max(20).default([]),
    customer: customerSchema.optional(),
    note: z.string().trim().max(500).optional().default(''),
    // Записать, даже если мастер в это время не работает по графику
    force: z.boolean().optional(),
  })
  .refine((d) => d.kind === 'queue' || (d.masterId && d.startsAt), { message: 'Для записи выберите мастера и время', path: ['startsAt'] });

export const updateSchema = z.object({
  masterId: z.number().int().nullable().optional(),
  startsAt: z.string().datetime({ offset: true }).optional(),
  serviceIds: z.array(z.number().int()).max(20).optional(),
  customer: customerSchema.optional(),
  note: z.string().trim().max(500).optional(),
  force: z.boolean().optional(),
});

export const startVisitSchema = z.object({ masterId: z.number().int().optional() });

export const closeSchema = z.object({
  settlement: settlementSchema.default({ payments: [] }),
  payRest: z.enum(['cash', 'card']).optional(),
  discount: z
    .object({
      amount: z.number().int().min(0).optional(),
      percent: z.number().int().min(0).max(100).optional(),
      reason: z.string().trim().max(200).default(''),
    })
    .optional(),
  note: z.string().max(500).optional().default(''),
  /** Списать одно посещение с абонемента клиента и не брать деньги за покрытые услуги */
  salonPassId: z.number().int().positive().optional(),
  /** Списать остаток подарочного сертификата. Покрывает то, что не закрыл абонемент. */
  giftCardId: z.number().int().positive().optional(),
  /** Баллы клиента: начисление за оплату и списание части счёта */
  loyalty: loyaltyInputSchema.optional(),
});

export const cancelVisitSchema = z.object({ reason: z.string().trim().max(200).optional().default(''), noShow: z.boolean().optional() });

const id = z.number().int().positive();
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД');

/** День салона (по умолчанию — сегодня) */
export const visitsDaySchema = z.object({ date: day.optional() });
export const visitIdSchema = z.object({ id });
export const updateInputSchema = updateSchema.extend({ id });
export const startInputSchema = startVisitSchema.extend({ id });
export const closeInputSchema = closeSchema.extend({ id });
/** Отмена оплаты: причина обязательна — деньги уходят из кассы */
export const unpayInputSchema = z.object({ id, reason: z.string().trim().min(2, 'Укажите причину').max(200) });
export const cancelInputSchema = cancelVisitSchema.extend({ id });
