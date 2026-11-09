import { z } from 'zod';

export const deviceSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название устройства').max(40, 'Название — до 40 символов'),
});

export const pairSchema = z.object({
  code: z.string().trim().regex(/^\d{6}$/, 'Код — 6 цифр'),
});

export const policySchema = z.object({
  devicesOnly: z.boolean(),
});
