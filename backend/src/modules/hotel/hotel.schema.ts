import { z } from 'zod';

export const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД');

export const createRoomSchema = z.object({
  name: z.string().trim().min(1, 'Укажите номер').max(40),
  floor: z.string().trim().max(20).optional().default(''),
  beds: z.number().int().min(1).max(12).optional().default(1),
  nightlyRate: z.number().int().min(0, 'Цена ночи не может быть отрицательной'),
  weekendRate: z.number().int().min(0).nullable().optional().default(null),
});

export const createStaySchema = z.object({
  roomId: z.number().int(),
  guestName: z.string().trim().max(80).optional().default(''),
  phone: z.string().max(30).optional().default(''),
  arrivesOn: day,
  departsOn: day,
  checkIn: z.boolean().optional().default(false),
  note: z.string().trim().max(300).optional().default(''),
});

export const createGroupSchema = z.object({
  roomIds: z.array(z.number().int()).min(2).max(20),
  guestName: z.string().trim().max(80).optional().default(''),
  phone: z.string().max(30).optional().default(''),
  arrivesOn: day,
  departsOn: day,
  checkIn: z.boolean().optional().default(false),
});

export const checkInGroupSchema = z.object({ stayIds: z.array(z.number().int()).min(2).max(20) });

export const checkoutSchema = z.object({ method: z.enum(['cash', 'card']) });

export const prepaySchema = z.object({ method: z.enum(['cash', 'card']), amount: z.number().int().positive('Сумма предоплаты больше нуля') });

export const addChargeSchema = z.object({ productId: z.number().int(), qty: z.number().int().min(1).max(99).optional().default(1) });

export const cancelStaySchema = z.object({ prepaid: z.enum(['cash', 'card', 'keep']).optional() });
