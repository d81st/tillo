import { z } from 'zod';

export const extendSessionSchema = z.object({ minutes: z.number().int().min(5).max(600) });

export const unextendSessionSchema = z.object({ minutes: z.number().int().min(1).max(10000).optional() });

export const moveSessionSchema = z.object({ stationId: z.number().int() });

export const setSessionCustomerSchema = z.object({
  customerId: z.number().int().positive().optional(),
  customerName: z.string().trim().max(100).optional(),
  phone: z.string().max(30).optional(),
});
