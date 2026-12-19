import { z } from 'zod';
import { customerRefSchema, settlementSchema } from '@hub/kit';
import { EXPERTISE_STATUSES } from './expertise.types.js';
import { VIN_RE, latinUpper, maxCarYear, normalizePlate, ownerNameError } from './valuation/index.js';

const text = (max: number) => z.string().trim().max(max);
const money = z.number().int().min(0, 'Сумма не может быть отрицательной').max(1_000_000_000, 'Слишком большая сумма');
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата — ГГГГ-ММ-ДД');
/** Дело принимают не позже завтрашнего дня (запас: в Узбекистане «сегодня» наступает раньше, чем по серверу) */
const receivedDate = date.refine((d) => d >= '2000-01-01' && Date.parse(`${d}T00:00:00Z`) <= Date.now() + 36 * 3600_000, 'Дата приёма не может быть в будущем');

/**
 * Госномер: латиница (русские буквы-двойники заменяются), формат по виду номера, как в техпаспорте — «30/A407KB».
 * Пустой — черновик. Номер не по форматам Узбекистана принимается как «другой формат» (до 15 знаков).
 */
export const plateSchema = text(40).superRefine((v, ctx) => {
  const { error } = normalizePlate(v);
  if (error) ctx.addIssue({ code: 'custom', message: error });
}).transform((v) => normalizePlate(v).plate);

export const caseSchema = customerRefSchema
  .extend({
  number: text(40).default(''),
  receivedOn: receivedDate,
  /** Дата заключения; пусто — день приёма. Не раньше приёма и не в будущем */
  reportedOn: receivedDate.nullable().default(null),
  carModel: text(100).min(1, 'Укажите автомобиль'),
  carYear: z.number().int().min(1950, 'Год — от 1950').refine((y) => y <= maxCarYear(), 'Год выпуска не может быть в будущем').nullable().default(null),
  plate: plateSchema.default(''),
  vin: text(40).transform(latinUpper).refine((v) => v === '' || VIN_RE.test(v), 'VIN — 17 знаков, латиница и цифры без I, O, Q').default(''),
  mileage: z.number().int().min(0, 'Пробег не может быть отрицательным').max(5_000_000).nullable().default(null),
  ownerName: text(120).superRefine((v, ctx) => {
    const problem = ownerNameError(v);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  }).default(''),
  purpose: text(120).default(''),
  note: text(500).default(''),
  expertId: z.number().int().positive().nullable().default(null),
  fee: money,
  })
  .refine((d) => d.reportedOn === null || d.reportedOn >= d.receivedOn, { message: 'Дата заключения не может быть раньше даты приёма', path: ['reportedOn'] });

const statusSchema = z.object({ status: z.enum(EXPERTISE_STATUSES) });

export const listQuery = z.object({
  status: z.enum(EXPERTISE_STATUSES).optional(),
  q: z.string().trim().max(100).optional(),
});

/** Оплата части или всей суммы: наличные, карта, онлайн; остаток — в долг (если включён модуль «Долги») */
export const payCaseSchema = settlementSchema.extend({
  amount: money.refine((v) => v > 0, 'Укажите сумму оплаты'),
});

/** Эксперт в списке: имя и признак «действует» */
export const expertSchema = z.object({ name: z.string().trim().min(1, 'Укажите имя эксперта').max(100, 'Имя — до 100 знаков'), active: z.boolean().default(true) });

const id = z.number().int().positive();

/* ---------- Вход серверных функций: номер из адреса — поле входа ---------- */
export const caseIdSchema = z.object({ id });
export const saveCaseSchema = caseSchema.extend({ id: id.optional() });
export const statusInputSchema = statusSchema.extend({ id });
export const payCaseInputSchema = payCaseSchema.extend({ id });
export const expertsListSchema = z.object({ all: z.boolean().optional() });
export const saveExpertSchema = expertSchema.extend({ id: id.optional() });
export const expertIdSchema = z.object({ id });
/** Заключение в Word: check — скачать для проверки (выдачей не считается) */
export const conclusionSchema = z.object({ id, check: z.boolean().optional() });
/** Правка данных заключения: разбор и текст ошибки по самому полю — в функции (поле «carColor», а не «details») */
export const detailsInputSchema = z.object({ id, basics: z.unknown().optional(), details: z.unknown().optional(), base: z.unknown().optional() });
