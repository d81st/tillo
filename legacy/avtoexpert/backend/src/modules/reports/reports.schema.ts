import { z } from 'zod';
import {
  int32NonNeg,
  money,
  positiveInt,
} from '../../common/schemas/common.js';
import {
  GEOMETRY_LEVELS,
  NORM_COLUMNS,
  TQY_ACTIONS,
} from '../reference/index.js';
import { REPORT_STATUSES } from './reports.completeness.js';
import { REPORT_NUMBER_RE } from './reports.number.js';
import { ownerNameError } from './reports.owner.js';
import { PHOTO_MAX_PER_REPORT } from './reports.photo.js';
import {
  CAR_CLASSES,
  CONDITION_SCALE,
  MAX_ECONOMIC_WEAR_PCT,
  REGION_TYPES,
  USAGE_TYPES,
} from './reports.valuation.js';
import {
  ENGINE_NUMBER_RE,
  TECH_PASSPORT_RE,
  VIN_RE,
} from './reports.vehicle.js';
import { WORK_KINDS } from './reports.works.js';

/**
 * Необязательные данные о машине (MBS-15, п. 605.15) и источники цен аналогов
 * (п. 605.12). `null` очищает значение.
 */
const shortText = (max: number) => z.string().trim().max(max).nullish();
/** Как в форме: пусто (null) или целое в границах. Ноль — не число мест и не объём. */
const rangedInt = (min: number, max: number, low: string, high: string) =>
  z.coerce.number().int().min(min, low).max(max, high).nullish();

/** Места, двери, объём и мощность — те же границы, что в форме. */
export const MIN_SEATS = 1;
export const MAX_SEATS = 60;
export const MIN_DOORS = 1;
export const MAX_DOORS = 6;
export const MIN_ENGINE_VOLUME = 500;
export const MAX_ENGINE_VOLUME = 10_000;
export const MIN_ENGINE_POWER = 20;
export const MAX_ENGINE_POWER = 1_000;
export const MIN_ENGINE_CYLINDERS = 1;
export const MAX_ENGINE_CYLINDERS = 16;

export const detailsFieldsSchema = z.object({
  manufacturer: shortText(100),
  modification: shortText(100),
  equipment: shortText(100),
  seats: rangedInt(MIN_SEATS, MAX_SEATS, 'От 1', 'Не больше 60'),
  doors: rangedInt(MIN_DOORS, MAX_DOORS, 'От 1', 'Не больше 6'),
  engineVolume: rangedInt(
    MIN_ENGINE_VOLUME,
    MAX_ENGINE_VOLUME,
    'От 500 см³',
    'Не больше 10 000 см³',
  ),
  enginePower: rangedInt(
    MIN_ENGINE_POWER,
    MAX_ENGINE_POWER,
    'От 20 л.с.',
    'Не больше 1000 л.с.',
  ),
  engineCylinders: rangedInt(
    MIN_ENGINE_CYLINDERS,
    MAX_ENGINE_CYLINDERS,
    'От 1',
    'Не больше 16',
  ),
  paintType: shortText(50),
  analog1Source: shortText(500),
  analog2Source: shortText(500),
  analog3Source: shortText(500),
});

const DAY_MS = 24 * 60 * 60 * 1000;
/** Раньше 2000 года заключений не бывает: защита от дат вроде «0001-01-01». */
const MIN_REPORT_DATE = new Date('2000-01-01T00:00:00Z');
const reportDate = z.coerce
  .date()
  .min(MIN_REPORT_DATE, 'Дата не раньше 2000 года');

export const createReportSchema = z
  .object({
    expert_id: z.uuid(),
    report_number: z
      .string()
      .trim()
      .regex(
        REPORT_NUMBER_RE,
        'Формат номера: день-номер/месяц/07, например 30-1/09/07',
      ),
    report_date: reportDate,
    application_date: reportDate,
  })
  .superRefine((d, ctx) => {
    // Запас в сутки: у клиента в Узбекистане (UTC+5) «сегодня» наступает раньше.
    if (d.report_date.getTime() > Date.now() + DAY_MS) {
      ctx.addIssue({
        code: 'custom',
        path: ['report_date'],
        message: 'Дата заключения не может быть в будущем',
      });
    }
    if (d.application_date.getTime() > d.report_date.getTime()) {
      ctx.addIssue({
        code: 'custom',
        path: ['application_date'],
        message: 'Дата заявки не может быть позже даты заключения',
      });
    }
    const m = d.report_number.match(REPORT_NUMBER_RE);
    if (
      m &&
      (Number(m[1]) !== d.report_date.getUTCDate() ||
        Number(m[3]) !== d.report_date.getUTCMonth() + 1)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['report_number'],
        message: 'День и месяц в номере должны совпадать с датой заключения',
      });
    }
  });

/** Подсказки запчастей: цена в первую очередь по этой модели. */
export const sparePartSuggestionsQuerySchema = z.object({
  model: z.string().trim().max(255).optional(),
});

/** Занятые номера на день заключения (подсказка следующего номера). */
export const reportNumberQuerySchema = z.object({
  // Настоящая дата (без 30 февраля и 99-го месяца), иначе база ответит ошибкой.
  date: z.iso.date().refine((d) => {
    const [y, m, day] = d.split('-').map(Number);
    const parsed = new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, day ?? 1));
    return (
      (y ?? 0) >= 2000 &&
      (y ?? 0) <= 2100 &&
      parsed.getUTCMonth() === (m ?? 1) - 1 &&
      parsed.getUTCDate() === day
    );
  }),
  exclude: z.uuid().optional(),
});

/** Текст до `max` символов (длина столбца в базе). */
const text = (max: number) =>
  z.string().trim().max(max, `Не длиннее ${max} символов`).optional();

const currentYear = () => new Date().getFullYear();

/**
 * Текстовые поля шага 2 с длинами столбцов: длинная строка иначе дошла бы до
 * базы и вернулась ошибкой 500. Те же ограничения действуют в автосохранении.
 */
const step2TextFields = {
  carModel: text(255),
  carColor: text(100),
  bodyType: text(100),
  licensePlate: text(50),
  techPassportPlace: text(255),
  odometerStatus: text(50),
  transmissionType: text(100),
  cameraModel: text(255),
};

/**
 * Поля шага 2 с форматом: те же правила при сохранении шага и в
 * автосохранении, чтобы неверное значение не попало в базу.
 */
const step2FormatFields = {
  // `car_year`, `mileage` are stored as Postgres `integer`.
  carYear: z.coerce
    .number()
    .int()
    .min(1950, 'Год выпуска не раньше 1950')
    .refine(
      (y) => y <= currentYear() + 1,
      'Год выпуска не может быть в будущем',
    ),
  mileage: int32NonNeg.max(5_000_000, 'Слишком большой пробег'),
  // Пустая строка остаётся пустой. Непустой VIN поднимается в верхний
  // регистр и проверяется той же регуляркой, что форма (только заглавные).
  vinCode: z.union([
    z.literal(''),
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(
        VIN_RE,
        'VIN должен содержать ровно 17 символов (A-Z, 0-9, без I, O, Q)',
      ),
  ]),
  // Пустая строка остаётся пустой. Непустой техпаспорт поднимается в верхний
  // регистр и проверяется той же регуляркой, что форма.
  techPassport: z.union([
    z.literal(''),
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(
        TECH_PASSPORT_RE,
        'Техпаспорт: 2–3 латинские буквы и 6–7 цифр, например AAF 1234567',
      ),
  ]),
  // Номер двигателя необязателен. Непустой — как в форме, заглавными.
  engineNumber: z.union([
    z.literal(''),
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(
        ENGINE_NUMBER_RE,
        'Номер двигателя: латинские буквы и цифры, как в техпаспорте',
      ),
  ]),
  // Пустая строка — черновик. Непустое ФИО — как в форме: два слова, буквы.
  ownerName: z
    .string()
    .trim()
    .max(255, 'Не длиннее 255 символов')
    .superRefine((value, ctx) => {
      if (value === '') return;
      const problem = ownerNameError(value);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    }),
};

export const step2Schema = z.object({
  ...step2TextFields,
  carYear: step2FormatFields.carYear.optional(),
  mileage: step2FormatFields.mileage.optional(),
  mileageByMethod: int32NonNeg.max(5_000_000).optional(),
  vinCode: step2FormatFields.vinCode.optional(),
  techPassport: step2FormatFields.techPassport.optional(),
  engineNumber: step2FormatFields.engineNumber.optional(),
  ownerName: step2FormatFields.ownerName.optional(),
  passportMatch: z.boolean().optional(),
  ...detailsFieldsSchema.shape,
});

/**
 * Поля оценки по MBS-15 (valuation.ts). `null` очищает значение.
 * Год снятия с производства и ручной износ остаются широкими: черновик
 * приходит посреди ввода, а формула сама ограничивает ручной износ.
 * Длина и экономический износ — как в форме. Длина короче 2 м меняет
 * среднегодовой пробег (прил. 9), поэтому её нельзя принять в обход.
 */
export const MIN_CAR_LENGTH_M = 2;
export const MAX_CAR_LENGTH_M = 12;

export const valuationFieldsSchema = z.object({
  bargainPct: z.coerce.number().int().min(80).max(100).nullish(),
  productionStopYear: z.coerce.number().int().min(0).max(2100).nullish(),
  carClass: z.enum(CAR_CLASSES).nullish(),
  carLengthM: z.coerce
    .number()
    .min(MIN_CAR_LENGTH_M, 'Не меньше 2 м')
    .max(MAX_CAR_LENGTH_M, 'Не больше 12 м')
    .nullish(),
  isLocal: z.boolean().nullish(),
  usageType: z.enum(USAGE_TYPES).nullish(),
  regionType: z.enum(REGION_TYPES).nullish(),
  partsDiscontinued: z.boolean().nullish(),
  priorAccidents: z.boolean().nullish(),
  manyOwners: z.boolean().nullish(),
  economicWearPct: z.coerce
    .number()
    .min(0, 'Не меньше 0%')
    .max(MAX_ECONOMIC_WEAR_PCT, `Не больше ${MAX_ECONOMIC_WEAR_PCT}% (п. 66)`)
    .nullish(),
  manualWearPct: z.coerce.number().min(0).max(100).nullish(),
  wearCondition: z
    .enum(Object.keys(CONDITION_SCALE) as [string, ...string[]])
    .nullish(),
});

const productionStatusSchema = z
  .enum(['В производстве', 'Снят с производства'])
  .or(z.literal(''));

/** Как в форме: ниже миллиона сум цена аналога или нового авто почти наверняка не в сумах. */
export const MIN_ANALOG_PRICE = 1_000_000;
/** Пробег аналога выше этого — скорее всего, перепутаны цена и пробег. */
export const MAX_ANALOG_MILEAGE = 2_000_000;

/** Пустая цена (0) или не меньше миллиона сум. */
const pricedInSums = (message: string) =>
  money.refine((price) => price === 0 || price >= MIN_ANALOG_PRICE, message);

const analogPrice = pricedInSums(
  'Слишком низкая цена: проверьте, не перепутаны ли цена и пробег',
);
const factoryPrice = pricedInSums(
  'Слишком низкая цена: укажите сумму в сумах полностью',
);
const analogMileage = int32NonNeg.max(
  MAX_ANALOG_MILEAGE,
  'Слишком большой пробег: проверьте, не перепутаны ли поля',
);

export const step3Schema = z.object({
  productionStatus: productionStatusSchema.optional(),
  // analog mileage columns are `integer` (int32); prices are `bigint`.
  analog1Mileage: analogMileage.optional(),
  analog1Price: analogPrice.optional(),
  analog2Mileage: analogMileage.optional(),
  analog2Price: analogPrice.optional(),
  analog3Mileage: analogMileage.optional(),
  analog3Price: analogPrice.optional(),
  factoryPrice: factoryPrice.optional(),
  ...valuationFieldsSchema.shape,
  ...detailsFieldsSchema.shape,
});

// Step 4 prices are stored as `bigint`; `hourly_rate` as `integer`.
// Сумму работы с нормо-часами считает сервер (`reprice` в репозитории):
// присланный `price` для таких строк не важен.
// Не больше, чем позволяет форма: 200 нормо-часов на строку.
const hoursSchema = z.number().min(0).max(200);
/** Строк в каждом списке шага 4: в заключении столько не бывает. */
const MAX_ROWS = 200;
/** Как в форме: меньше тысячи сум почти наверняка введено не в сумах. */
export const MIN_HOURLY_RATE = 1_000;
/** И выше этого: скорее всего, лишний ноль. */
export const MAX_HOURLY_RATE = 10_000_000;

const hourlyRate = int32NonNeg
  .min(
    MIN_HOURLY_RATE,
    'Слишком маленький нормо-час: укажите сумму в сумах, например 120 000',
  )
  .max(
    MAX_HOURLY_RATE,
    'Слишком большой нормо-час: проверьте, не лишний ли ноль',
  );

/** Ставка СТО: пустая (0) или такой же нормо-час, как у заключения. */
const sourceHourlyRate = int32NonNeg
  .max(MAX_HOURLY_RATE, 'Слишком большой нормо-час')
  .refine(
    (rate) => rate === 0 || rate >= MIN_HOURLY_RATE,
    'Нормо-час в сумах, например 120 000',
  );

const name255 = z.string().trim().min(1).max(255, 'Не длиннее 255 символов');
// Названия работ из сборника норм бывают длиннее 800 знаков (столбец — 1000).
const workName = z.string().trim().min(1).max(1000, 'Не длиннее 1000 символов');

const repairWorkSchema = z.object({
  part_name: workName,
  kind: z.enum(WORK_KINDS).default('repair'),
  hours: hoursSchema.nullish(),
  qty: z.number().positive().max(1_000).default(1),
  norm_n: positiveInt.nullish(),
  // Устаревшие поля (до работ по нормам), только для старых клиентов.
  type: z.string().trim().max(50).optional(),
  complexity: z.string().trim().max(50).optional(),
  price: money.default(0),
});

const paintWorkSchema = z.object({
  part_name: workName,
  paint_hours: hoursSchema.nullish(),
  polish_hours: hoursSchema.nullish(),
  paint_price: money.default(0),
  polish_price: money.default(0),
});

const lineItemSchema = z.object({
  name: name255,
  qty: positiveInt.max(1_000),
  price: money,
});

const materialSchema = z.object({
  name: name255,
  qty: z.coerce.number().positive().max(1_000_000),
  unit: z.string().trim().max(20).optional(),
  price: money,
});

// УТС (MBS-15 п. 88–100): отметки эксперта, расчёт — `reference/tqy.ts`.
const tqySchema = z.object({
  excluded: z.boolean().default(false),
  elements: z
    .array(
      z.object({
        code: z.string().trim().min(1).max(10),
        action: z.enum(TQY_ACTIONS),
        welded: z.boolean().optional(),
      }),
    )
    .max(100)
    .default([]),
  paintedElements: z.number().int().min(0).max(50).nullable().default(null),
  fullPaint: z.boolean().default(false),
  disassembly: z
    .object({ full: z.boolean(), front: z.boolean(), rear: z.boolean() })
    .default({ full: false, front: false, rear: false }),
  geometry: z.enum(GEOMETRY_LEVELS).nullable().default(null),
});

/** Повреждение при осмотре: часть, вид (текст для документа) и уточнение. */
const damageSchema = z.object({
  part: z.string().trim().min(1, 'Укажите часть автомобиля').max(255),
  damage: z.string().trim().min(1, 'Укажите вид повреждения').max(200),
  note: z.string().trim().max(300).optional(),
});

const step4Fields = {
  hourly_rate: hourlyRate,
  // Акт осмотра: что повреждено (MBS-15, раздел «кўздан кечириш»).
  damages: z.array(damageSchema).max(MAX_ROWS),
  // СТО, по которым определён нормо-час (MBS-15, п. 605.56).
  hourly_sources: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(150),
        rate: sourceHourlyRate.nullish(),
      }),
    )
    .max(10)
    .nullish(),
  // Колонка сборника норм, выбранная вручную; `null` — по модели и классу.
  norm_column: z.enum(NORM_COLUMNS).nullish(),
  tqy: tqySchema.nullish(),
  repair_works: z.array(repairWorkSchema).max(MAX_ROWS),
  paint_works: z.array(paintWorkSchema).max(MAX_ROWS),
  spare_parts: z.array(lineItemSchema).max(MAX_ROWS),
  materials: z.array(materialSchema).max(MAX_ROWS),
};

export const step4Schema = z.object({
  ...step4Fields,
  damages: step4Fields.damages.default([]),
  repair_works: step4Fields.repair_works.default([]),
  paint_works: step4Fields.paint_works.default([]),
  spare_parts: step4Fields.spare_parts.default([]),
  materials: step4Fields.materials.default([]),
});

/**
 * Шаг 4 в автосохранении: только присланные поля. Без `.default([])`,
 * иначе отсутствующий список превратился бы в пустой и стёр строки.
 */
export const step4PatchSchema = z.object(step4Fields).partial();

export const step5Schema = z.object({}).passthrough();

// Autosave payload: every column the repository allow-list writes is validated
// here (a wrong type or length would otherwise reach the database as a 500);
// step-4 lists are checked by `step4PatchSchema` in the repository. `version` is an optional non-negative integer used
// for optimistic concurrency control: when the client supplies it, the server
// commits the autosave only if `reports.version` still equals that value and
// otherwise responds with HTTP 409 + `{ details: { current_version } }` so the
// client can reconcile. When `version` is omitted the autosave is forced and
// still increments the server-side version. All other fields are passed
// through to the repository, which applies its own column allow-list.
export const autosaveSchema = valuationFieldsSchema
  .extend({
    ...detailsFieldsSchema.shape,
    ...Object.fromEntries(
      Object.entries(step2TextFields).map(([k, v]) => [k, v.nullable()]),
    ),
    ...Object.fromEntries(
      Object.entries(step2FormatFields).map(([k, v]) => [k, v.nullish()]),
    ),
    analog1Mileage: analogMileage.nullish(),
    analog1Price: analogPrice.nullish(),
    analog2Mileage: analogMileage.nullish(),
    analog2Price: analogPrice.nullish(),
    analog3Mileage: analogMileage.nullish(),
    analog3Price: analogPrice.nullish(),
    factoryPrice: factoryPrice.nullish(),
    productionStatus: productionStatusSchema.nullish(),
    passportMatch: z.boolean().nullish(),
    mileageByMethod: int32NonNeg.max(5_000_000).nullish(),
    version: int32NonNeg.optional(),
  })
  .passthrough()
  .refine(
    (value) => Object.keys(value).length > 0,
    'Autosave payload is empty',
  );

/** Тело `DELETE /api/reports/:id`: причина нужна для уже скачанного заключения. */
export const deleteReportSchema = z
  .object({ reason: z.string().trim().max(500).optional() })
  .default({});

export const reportsQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  search: z.string().trim().max(100).optional(),
  status: z.enum(REPORT_STATUSES).optional(),
});

// PATCH /api/reports/:reportId/photos/:photoId body.
// `caption` is NFC-normalized and bounded to 200 Unicode code points (grapheme
// count via the spread operator, so combining characters are counted per code
// point). `position` is a 1..PHOTO_MAX_PER_REPORT (6) integer matching the per-report photo limit.
// At least one of `caption` / `position` must be present.
export const photoPatchSchema = z
  .object({
    caption: z
      .string()
      .transform((s) => s.normalize('NFC'))
      .refine((s) => [...s].length <= 200, { message: 'caption_too_long_200' })
      .nullable()
      .optional(),
    position: z
      .number()
      .int({ message: 'position_must_be_integer' })
      .min(1, { message: 'position_out_of_range' })
      .max(PHOTO_MAX_PER_REPORT, { message: 'position_out_of_range' })
      .optional(),
  })
  .refine((b) => b.caption !== undefined || b.position !== undefined, {
    message: 'empty_patch_body',
  });

export type PhotoPatch = z.infer<typeof photoPatchSchema>;

export type Step4Input = z.infer<typeof step4Schema>;
export type Step4Patch = z.infer<typeof step4PatchSchema>;
