import { z } from 'zod';
import { loyaltyInputSchema, settlementSchema } from '@hub/kit';

export const closeSchema = z.object({
  settlement: settlementSchema.default({ payments: [] }),
  // Совместимость со старым клиентом: один способ оплаты на всю сумму
  paymentMethod: z.enum(['cash', 'card', 'transfer']).optional(),
  amountFinal: z.number().int().min(0).optional(), // ручная корректировка суммы за время (админ)
  discount: z
    .object({
      amount: z.number().int().min(0).optional(),
      percent: z.number().int().min(0).max(100).optional(),
      reason: z.string().trim().max(200).default(''),
    })
    .optional(),
  refundMethod: z.enum(['cash', 'card']).default('cash'),
  // Остаток после частей оплаты — этим способом (самый частый случай «всё наличными/картой»)
  payRest: z.enum(['cash', 'card']).optional(),
  // Момент, на который кассир показал счёт (serverNow из preview): минута, сменившаяся
  // пока клиент платит, не ломает оплату. Принимается, если не старше 10 минут.
  billAt: z.string().datetime({ offset: true }).optional(),
  note: z.string().max(500).optional().default(''),
  // Аварийная остановка владельцем: причина обязательна, попадает в аудит
  emergencyReason: z.string().trim().max(300).optional(),
  // Досрочно: купленный блок не доигран — время по факту по тарифу, не дороже блока
  early: z.boolean().optional(),
  // Оплатить время абонементом клиента: списываются сыгранные минуты (сколько есть на абонементе)
  membershipId: z.number().int().positive().optional(),
  // Баллы клиента: чей счёт (начисление) и сколько баллов списать в счёт оплаты
  loyalty: loyaltyInputSchema.optional(),
  // Сессия дольше 6 часов без пакета: кассир подтвердил, что сумма верная
  longConfirmed: z.boolean().optional(),
});

const id = z.number().int().positive();

/** Закрыть сессию номер id с оплатой */
export const closeSessionSchema = closeSchema.extend({ id });

/** Отменить ошибочный старт: причина — в аудит (до 200 символов) */
/** Отмена оплаты: причина обязательна — деньги уходят из кассы */
export const unpaySessionSchema = z.object({ id, reason: z.string().trim().min(2, 'Укажите причину').max(200) });
export const cancelSessionSchema = z.object({ id, reason: z.string().optional().default('') });
