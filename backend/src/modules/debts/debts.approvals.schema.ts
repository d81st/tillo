import { z } from 'zod';

export const approvePaymentsSchema = z.object({ paymentIds: z.array(z.number().int().positive()).min(1).max(500) });

export const disputePaymentSchema = z.object({ note: z.string().trim().min(3, 'Опишите, что не сходится').max(300) });
