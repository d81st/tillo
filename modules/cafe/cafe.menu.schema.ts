import { z } from 'zod';

/** Меню гостя: код заведения из QR и стол (если QR на столе); неверный код — 404 от сервиса, как раньше */
export const guestMenuSchema = z.object({
  token: z.string().max(60),
  table: z.number().int().positive().nullable().optional(),
});
