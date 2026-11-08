import { z } from 'zod';
import { TRUST_STATUSES, type TrustStatus } from '../../core/credit.js';

export const customerSchema = z.object({
  name: z.string().trim().min(1, 'Укажите имя').max(100),
  phone: z.string().max(30).optional().default(''),
  note: z.string().max(300).optional().default(''),
  defaultDiscountPct: z.number().int().min(0).max(100).optional().default(0),
  /** Поручитель — клиент этого же клуба (его история видна в карточке) */
  guarantorId: z.number().int().positive().nullable().optional(),
  /** Клиент согласен на хранение его данных */
  consent: z.boolean().optional(),
});

export const trustSchema = z.object({
  trustStatus: z.enum(TRUST_STATUSES as [TrustStatus, ...TrustStatus[]]).optional(),
  personalLimit: z.number().int().min(0).nullable().optional(),
  statusReason: z.string().trim().max(200).optional().default(''),
});

export const customerUpdateSchema = customerSchema.merge(trustSchema).extend({ isActive: z.boolean().optional().default(true) });

export type CustomerInput = z.infer<typeof customerSchema>;
export type CustomerUpdateInput = z.infer<typeof customerUpdateSchema>;
