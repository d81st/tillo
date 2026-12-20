import { z } from 'zod';

export const platformSettingsSchema = z.object({
  signupOpen: z.boolean(),
  trialDays: z.number().int().min(1, 'Пробный период — от 1 до 90 дней').max(90, 'Пробный период — от 1 до 90 дней'),
  graceDays: z.number().int().min(0, 'Льготные дни — от 0 до 30').max(30, 'Льготные дни — от 0 до 30'),
  payContact: z.string().trim().max(300, 'Как оплатить — до 300 символов'),
  corePrice: z.number().int().min(0, 'Цена не может быть отрицательной').max(1_000_000_000, 'Слишком большая цена').optional(),
  yearMonths: z.number().int().min(1, 'Месяцев в цене года — от 1 до 12').max(12, 'Месяцев в цене года — от 1 до 12').optional(),
  moduleTrialDays: z.number().int().min(0, 'Пробный срок модуля — от 0 до 90 дней').max(90, 'Пробный срок модуля — от 0 до 90 дней').optional(),
});

const planSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название тарифа').max(60, 'Название — до 60 символов'),
  price: z.number().int().min(0, 'Цена не может быть отрицательной').max(1_000_000_000, 'Слишком большая цена'),
  description: z.string().trim().max(300, 'Описание — до 300 символов').optional().default(''),
  isActive: z.boolean().optional().default(true),
});

const paymentSchema = z.object({
  planId: z.number().int().positive().nullable().optional(),
  months: z.number().int().min(1, 'Срок — от 1 до 36 месяцев').max(36, 'Срок — от 1 до 36 месяцев'),
  amount: z.number().int().min(0, 'Сумма не может быть отрицательной').max(1_000_000_000_000, 'Слишком большая сумма'),
  note: z.string().trim().max(300, 'Заметка — до 300 символов').optional().default(''),
});

/** Доступ без оплаты: «без ограничения» или новый срок пробного периода */
const accessSchema = z
  .object({
    free: z.boolean().optional(),
    // Дата (ГГГГ-ММ-ДД), до конца которой действует пробный период
    trialUntil: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата в формате ГГГГ-ММ-ДД').optional(),
  })
  .refine((v) => v.free !== undefined || v.trialUntil !== undefined, { message: 'Укажите, что изменить' });

export type PlatformSettingsInput = z.infer<typeof platformSettingsSchema>;
export type PlanInput = z.infer<typeof planSchema>;
export type PaymentInput = z.infer<typeof paymentSchema>;
export type AccessInput = z.infer<typeof accessSchema>;

const money = (what: string) => z.number().int().min(0, `${what}: не может быть отрицательной`).max(1_000_000_000, `${what}: слишком большая`);
export const modulePricesSchema = z.object({
  prices: z
    .array(z.object({ module: z.string().trim().min(1).max(40), price: money('Цена'), unitPrice: money('Цена за единицу'), includedUnits: z.number().int().min(0).max(100_000) }))
    .max(60),
});
export type ModulePricesInput = z.infer<typeof modulePricesSchema>;

const id = z.number().int().positive();
/** Бизнес, о котором речь (оплаты, расчёт цены) */
export const businessIdSchema = z.object({ businessId: id });
/** Тариф: без id — новый */
export const savePlanSchema = planSchema.extend({ id: id.optional() });
export const planIdSchema = z.object({ id });
export const recordPaymentSchema = paymentSchema.extend({ businessId: id });
export const setAccessSchema = accessSchema.extend({ businessId: id });
