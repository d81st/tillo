import { z } from 'zod';
import { GEOMETRY_LEVELS, TQY_ACTIONS } from '@/features/reports/lib/tqy';
import { NORM_COLUMNS, WORK_KINDS } from '@/features/reports/lib/works';

// PostgreSQL constraints: `hourly_rate` and spare-part `qty` columns are
// `integer` (int32); prices are `bigint` deserialised as JS number (capped at
// MAX_SAFE_INTEGER). Суммы работ считаются по нормо-часам (см. lib/works.ts).
const TOO_LARGE = 'Значение превышает допустимый диапазон';
/** Строк в каждом списке (как на сервере). */
const MAX_ROWS = 200;
const TOO_MANY_ROWS = `Не больше ${MAX_ROWS} строк`;

const hours = (what: string) =>
  z
    .number({ error: `Укажите нормо-часы ${what}` })
    .min(0, 'Нормо-часы не могут быть отрицательными')
    .max(200, 'Слишком много нормо-часов: проверьте значение');

/** Нормо-час ниже этого почти наверняка введён не в сумах. */
export const MIN_HOURLY_RATE = 1_000;
/** И выше этого: скорее всего, лишний ноль. */
export const MAX_HOURLY_RATE = 10_000_000;

/** Как на сервере: сумма до 1 трлн сум (больше — почти наверняка лишние нули). */
const MONEY_MAX = 1_000_000_000_000;
const money = z
  .number()
  .min(0, 'Цена не может быть отрицательной')
  .max(MONEY_MAX, 'Слишком большая сумма: проверьте, не лишние ли нули');

export const damageSchema = z.object({
  part: z
    .string()
    .trim()
    .min(1, 'Выберите или впишите часть автомобиля')
    .max(255, 'Не длиннее 255 символов'),
  damage: z.string().trim().min(1, 'Выберите вид повреждения').max(200, 'Не длиннее 200 символов'),
  note: z.string().trim().max(300, 'Не длиннее 300 символов').optional(),
});

export const repairWorkSchema = z.object({
  part_name: z
    .string()
    .trim()
    .min(1, 'Укажите название работы')
    .max(1000, 'Не длиннее 1000 символов'),
  kind: z.enum(WORK_KINDS),
  hours: hours('работы').gt(0, 'Нормо-часы должны быть больше 0'),
  qty: z.number().gt(0, 'Количество должно быть больше 0').max(1_000, TOO_LARGE),
  norm_n: z.number().int().nullable().optional(),
});

export const paintWorkSchema = z
  .object({
    part_name: z.string().trim().min(1, 'Укажите элемент').max(1000, 'Не длиннее 1000 символов'),
    paint_hours: hours('окраски'),
    polish_hours: hours('полировки'),
  })
  .refine((w) => w.paint_hours > 0 || w.polish_hours > 0, {
    message: 'Укажите нормо-часы окраски или полировки',
    path: ['paint_hours'],
  });

export const sparePartSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название запчасти').max(255, 'Не длиннее 255 символов'),
  qty: z
    .number()
    .int('Количество — целое число')
    .min(1, 'Количество должно быть не менее 1')
    .max(1_000, TOO_LARGE),
  price: money.gt(0, 'Укажите цену запчасти'),
});

export const materialSchema = z.object({
  name: z.string().trim().min(1, 'Укажите название материала').max(255, 'Не длиннее 255 символов'),
  // Дробное количество: 0,6 кг грунтовки.
  qty: z.number().gt(0, 'Количество должно быть больше 0').max(1_000_000, TOO_LARGE),
  unit: z.string().trim().max(20, 'Не длиннее 20 символов').optional(),
  price: money.gt(0, 'Укажите цену материала'),
});

export const step4Schema = z.object({
  hourly_rate: z
    .number({ error: 'Укажите нормо-час' })
    .min(MIN_HOURLY_RATE, 'Слишком маленький нормо-час: укажите сумму в сумах, например 120 000')
    .max(MAX_HOURLY_RATE, 'Слишком большой нормо-час: проверьте, не лишний ли ноль'),
  norm_column: z.enum(NORM_COLUMNS).nullable().optional(),
  hourly_sources: z
    .array(
      z.object({
        name: z.string().trim().min(1, 'Укажите название СТО').max(150),
        rate: z
          .number()
          .int('Целое число')
          .min(0)
          .max(MAX_HOURLY_RATE, 'Слишком большой нормо-час')
          .refine((r) => r === 0 || r >= MIN_HOURLY_RATE, 'Нормо-час в сумах, например 120 000')
          .optional(),
      }),
    )
    .max(10, 'Не больше 10 СТО')
    .optional(),
  tqy: z
    .object({
      excluded: z.boolean(),
      elements: z.array(
        z.object({
          code: z.string().min(1, 'Выберите элемент кузова'),
          action: z.enum(TQY_ACTIONS),
          welded: z.boolean().optional(),
        }),
      ),
      paintedElements: z.number().int().min(0).max(50, 'Не больше 50').nullable(),
      fullPaint: z.boolean(),
      disassembly: z.object({ full: z.boolean(), front: z.boolean(), rear: z.boolean() }),
      geometry: z.enum(GEOMETRY_LEVELS).nullable(),
    })
    .nullable()
    .optional(),
  damages: z
    .array(damageSchema)
    .min(1, 'Добавьте хотя бы одно повреждение')
    .max(MAX_ROWS, TOO_MANY_ROWS),
  repair_works: z
    .array(repairWorkSchema)
    .min(1, 'Добавьте минимум одну работу')
    .max(MAX_ROWS, TOO_MANY_ROWS),
  paint_works: z.array(paintWorkSchema).max(MAX_ROWS, TOO_MANY_ROWS),
  spare_parts: z.array(sparePartSchema).max(MAX_ROWS, TOO_MANY_ROWS),
  materials: z.array(materialSchema).max(MAX_ROWS, TOO_MANY_ROWS),
});

export type Step4FormData = z.infer<typeof step4Schema>;
export type RepairWorkFormData = z.infer<typeof repairWorkSchema>;
export type PaintWorkFormData = z.infer<typeof paintWorkSchema>;
export type SparePartFormData = z.infer<typeof sparePartSchema>;
export type MaterialFormData = z.infer<typeof materialSchema>;
