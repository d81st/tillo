import { z } from 'zod';
import { plateSchema } from './expertise.schema.js';
import { ENGINE_NUMBER_RE, latinUpper, TECH_PASSPORT_RE, VIN_RE, maxCarYear, ownerNameError, CAR_CLASSES, CONDITION_SCALE, GEOMETRY_LEVELS, NORM_COLUMNS, REGION_TYPES, TQY_ACTIONS, USAGE_TYPES, WORK_KINDS } from './valuation/index.js';

/**
 * Проверка данных заключения. Правила — как в форме AvtoExpert Pro: диапазоны чисел, «цена аналога — не меньше миллиона сум»
 * (меньше почти наверняка введено не в сумах), нормо-час от тысячи. Приходит частями (автосохранение) — все поля необязательны;
 * список, если прислан, заменяется целиком.
 */
const text = (max: number) => z.string().trim().max(max);
const ranged = (min: number, max: number, lo: string, hi: string) => z.number().int().min(min, lo).max(max, hi).nullable();
const money = z.number().int().min(0, 'Сумма не может быть отрицательной').max(1_000_000_000_000, 'Слишком большая сумма');
/** Пустая цена (0) или не меньше миллиона сум */
const pricedInSums = (message: string) => money.refine((p) => p === 0 || p >= 1_000_000, message);
const hours = z.number().min(0).max(200).nullable();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Дата — ГГГГ-ММ-ДД');
const MAX_ROWS = 200;

const analog = z.object({
  mileage: z.number().int().min(0).max(2_000_000, 'Слишком большой пробег: проверьте, не перепутаны ли поля').nullable(),
  price: pricedInSums('Слишком низкая цена: проверьте, не перепутаны ли цена и пробег').nullable(),
  source: text(500),
});

const tqy = z.object({
  excluded: z.boolean(),
  elements: z.array(z.object({ code: z.string().trim().min(1).max(10), action: z.enum(TQY_ACTIONS), welded: z.boolean().optional() })).max(100),
  paintedElements: z.number().int().min(0).max(50).nullable(),
  fullPaint: z.boolean(),
  disassembly: z.object({ full: z.boolean(), front: z.boolean(), rear: z.boolean() }),
  geometry: z.enum(GEOMETRY_LEVELS).nullable(),
});

export const detailsSchema = z.object({
  // Автомобиль
  carColor: text(50),
  bodyType: text(100),
  // Пустое — черновик; непустое поднимается в верхний регистр и проверяется (как в форме AvtoExpert Pro)
  techPassport: text(255).transform(latinUpper).refine((v) => v === '' || TECH_PASSPORT_RE.test(v), 'Техпаспорт: 2–3 латинские буквы и 6–7 цифр, например AAF 1234567'),
  techPassportPlace: text(255),
  odometerStatus: z.enum(['', 'Исправен', 'Неисправен']),
  engineNumber: text(255).transform(latinUpper).refine((v) => v === '' || ENGINE_NUMBER_RE.test(v), 'Номер двигателя: латинские буквы и цифры, как в техпаспорте'),
  manufacturer: text(100),
  modification: text(100),
  equipment: text(100),
  seats: ranged(1, 60, 'От 1', 'Не больше 60'),
  doors: ranged(1, 6, 'От 1', 'Не больше 6'),
  engineVolume: ranged(500, 10_000, 'От 500 см³', 'Не больше 10 000 см³'),
  enginePower: ranged(20, 1000, 'От 20 л.с.', 'Не больше 1000 л.с.'),
  engineCylinders: ranged(1, 16, 'От 1', 'Не больше 16'),
  paintType: text(50),
  transmissionType: text(100),
  cameraModel: text(255),
  passportMatch: z.boolean().nullable(),
  // Оценка
  valuationOn: date.nullable(),
  productionStatus: z.enum(['', 'В производстве', 'Снят с производства']),
  productionStopYear: z.number().int().min(1950, 'Год — от 1950').max(new Date().getFullYear(), 'Год снятия не может быть в будущем').nullable(),
  analogs: z.array(analog).max(3),
  factoryPrice: pricedInSums('Слишком низкая цена: укажите сумму в сумах полностью').nullable(),
  bargainPct: z.number().int().min(80).max(100).nullable(),
  carClass: z.enum(CAR_CLASSES).nullable(),
  carLengthM: z.number().min(2, 'Не меньше 2 м').max(12, 'Не больше 12 м').nullable(),
  isLocal: z.boolean().nullable(),
  usageType: z.enum(USAGE_TYPES).nullable(),
  regionType: z.enum(REGION_TYPES).nullable(),
  partsDiscontinued: z.boolean().nullable(),
  priorAccidents: z.boolean().nullable(),
  manyOwners: z.boolean().nullable(),
  economicWearPct: z.number().min(0, 'Не меньше 0%').max(20, 'Не больше 20% (п. 66)').nullable(),
  manualWearPct: z.number().min(0).max(100).nullable(),
  wearCondition: z.enum(Object.keys(CONDITION_SCALE) as [keyof typeof CONDITION_SCALE, ...Array<keyof typeof CONDITION_SCALE>]).nullable(),
  // Повреждения, работы, запчасти, материалы
  hourlyRate: z.number().int().min(1_000, 'Слишком маленький нормо-час: укажите сумму в сумах, например 120 000').max(10_000_000, 'Слишком большой нормо-час: проверьте, не лишний ли ноль').nullable(),
  hourlySources: z.array(z.object({ name: text(150).min(1), rate: z.number().int().min(0).max(10_000_000, 'Слишком большой нормо-час').refine((r) => r === 0 || r >= 1_000, 'Нормо-час в сумах, например 120 000').nullable() })).max(10),
  normColumn: z.enum(NORM_COLUMNS).nullable(),
  tqy: tqy.nullable(),
  damages: z.array(z.object({ part: text(255).min(1, 'Укажите часть автомобиля'), damage: text(200).min(1, 'Укажите вид повреждения'), note: text(300).optional() })).max(MAX_ROWS),
  works: z.array(z.object({ name: text(1000).min(1), kind: z.enum(WORK_KINDS), hours, qty: z.number().positive().max(1000), normN: z.number().int().positive().nullable(), price: money })).max(MAX_ROWS),
  paint: z.array(z.object({ name: text(1000).min(1), paintHours: hours, polishHours: hours, paintPrice: money, polishPrice: money })).max(MAX_ROWS),
  parts: z.array(z.object({ name: text(255).min(1), qty: z.number().int().positive().max(1000), price: money })).max(MAX_ROWS),
  materials: z.array(z.object({ name: text(255).min(1), qty: z.number().positive().max(1_000_000), unit: text(20), price: money })).max(MAX_ROWS),
});

/** Основные поля дела, которые эксперт правит вместе с данными (остальное — офис: клиент, сумма, эксперт, номер) */
export const basicsSchema = z.object({
  carModel: text(100).min(1, 'Укажите автомобиль'),
  carYear: z.number().int().min(1950, 'Год — от 1950').refine((y) => y <= maxCarYear(), 'Год выпуска не может быть в будущем').nullable(),
  plate: plateSchema,
  vin: text(40).transform(latinUpper).refine((v) => v === '' || VIN_RE.test(v), 'VIN — 17 знаков, латиница и цифры без I, O, Q'),
  mileage: z.number().int().min(0, 'Пробег не может быть отрицательным').max(5_000_000).nullable(),
  ownerName: text(120).superRefine((v, ctx) => {
    const problem = ownerNameError(v);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  }),
});

/**
 * Защита от одновременной правки: вместе с правкой экран присылает, какими он видел эти поля (`base`). Если с тех пор поле
 * изменил кто-то другой, сервер не затирает чужое, а отвечает 409 EDIT_CONFLICT со списком таких полей. Нет `base` — как раньше.
 */
const baseValues = z.record(z.string().max(40), z.unknown());

export const detailsPatchSchema = z.object({
  basics: basicsSchema.partial().optional(),
  details: detailsSchema.partial().optional(),
  base: z.object({ basics: baseValues.optional(), details: baseValues.optional() }).optional(),
});

export const normsQuery = z.object({
  model: z.string().trim().max(100).optional(),
  carClass: z.enum(CAR_CLASSES).optional(),
  column: z.enum(NORM_COLUMNS).optional(),
});

export const partsQuery = z.object({ model: z.string().trim().max(120).default('') });
