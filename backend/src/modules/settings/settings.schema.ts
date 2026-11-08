import { MODULES } from '../../core/modules.js';
import { z } from 'zod';
import { INDUSTRIES } from '../../core/settings.js';

export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const time = (msg: string) => z.string().regex(TIME_RE, msg);

export const businessSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название клуба').max(60),
  phone: z.string().max(30).optional().default(''),
  address: z.string().trim().max(200).optional().default(''),
  openTime: time('Время в формате ЧЧ:ММ'),
  closeTime: time('Время в формате ЧЧ:ММ'),
  // Склад отдельно от бара (продают только с бара)
  separateWarehouse: z.boolean().optional(),
  industry: z.enum(INDUSTRIES).optional(),
  // Долги: лимиты по умолчанию, срок возврата, быстрые причины
  creditLimitNormal: z.number().int().min(0).optional(),
  creditLimitReliable: z.number().int().min(0).optional(),
  debtTermDays: z.number().int().min(1, 'Срок — от 1 дня').max(365, 'Срок — не больше 365 дней').optional(),
  debtReasons: z.array(z.string().trim().min(1).max(40)).max(12).optional(),
  // Брони
  bookingGraceMin: z.number().int().min(0, 'От 0 минут').max(120, 'Не больше 120 минут').optional(),
  bookingNoShowMin: z.number().int().min(5, 'От 5 минут').max(240, 'Не больше 240 минут').optional(),
  bookingDaysAhead: z.number().int().min(1, 'От 1 дня').max(365, 'Не больше 365 дней').optional(),
  // Старт с опозданием: 0 — выключен
  lateStartMaxMin: z.number().int().min(0, 'От 0 минут').max(120, 'Не больше 120 минут').optional(),
  // Чек-листы смены: до 20 пунктов, каждый до 80 символов
  checklistOpen: z.array(z.string().trim().min(1).max(80, 'Пункт чек-листа — до 80 символов')).max(20, 'Не больше 20 пунктов').optional(),
  checklistClose: z.array(z.string().trim().min(1).max(80, 'Пункт чек-листа — до 80 символов')).max(20, 'Не больше 20 пунктов').optional(),
  // Автовыход сотрудников при простое: 0 — выключен
  idleLogoutMin: z.union([z.literal(0), z.literal(15), z.literal(30), z.literal(60)]).optional(),
});

// ---------- Модули клуба ----------
export const modulesSchema = z.array(z.enum(MODULES)).max(MODULES.length);

export const modulesBodySchema = z.object({ modules: modulesSchema });

export const onboardingSchema = z.object({ name: z.string().trim().min(1, 'Укажите название клуба').max(60), modules: modulesSchema, industry: z.enum(INDUSTRIES).optional() });

export type BusinessInput = z.infer<typeof businessSchema>;
export type OnboardingInput = z.infer<typeof onboardingSchema>;
