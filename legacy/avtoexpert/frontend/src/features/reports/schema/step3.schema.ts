import { z } from 'zod';
import {
  CAR_CLASSES,
  CONDITION_SCALE,
  type ConditionKey,
  MAX_ECONOMIC_WEAR_PCT,
  MAX_PHYSICAL_WEAR_PCT,
  MIN_MANUAL_WEAR_PCT,
  minAnalogs,
  REGION_TYPES,
  USAGE_TYPES,
} from '@/features/reports/lib/valuation';

// PostgreSQL constraints: analog mileage = `integer` (int32),
// price columns = `bigint` deserialised as JS number (capped at MAX_SAFE_INTEGER).
const PG_INT32_MAX = 2_147_483_647;
const TOO_LARGE = 'Значение превышает допустимый диапазон';

/** Длина для среднегодового пробега: те же границы, что на сервере. */
export const MIN_CAR_LENGTH_M = 2;
export const MAX_CAR_LENGTH_M = 12;

/** Ниже этой цены «автомобиль-аналог» почти наверняка введён с ошибкой. */
export const MIN_ANALOG_PRICE = 1_000_000;
/** Выше этого пробега тоже, скорее всего, перепутаны поля. */
export const MAX_ANALOG_MILEAGE = 2_000_000;

/** Как на сервере: сумма до 1 трлн сум (больше — почти наверняка лишние нули). */
const MONEY_MAX = 1_000_000_000_000;
const money = z
  .number()
  .min(0, 'Цена не может быть отрицательной')
  .max(MONEY_MAX, 'Слишком большая сумма: проверьте, не лишние ли нули');
const mileage = z
  .number()
  .min(0, 'Пробег не может быть отрицательным')
  .max(PG_INT32_MAX, TOO_LARGE);

export const step3Schema = z
  .object({
    production_status: z.enum(['В производстве', 'Снят с производства'], {
      error: 'Выберите статус производства',
    }),
    production_stop_year: z.number().int('Год — целое число').optional(),
    analog1_mileage: mileage,
    analog1_price: money,
    analog2_mileage: mileage,
    analog2_price: money,
    analog3_mileage: mileage,
    analog3_price: money,
    analog1_source: z.string().trim().max(500, 'Не длиннее 500 символов').optional(),
    analog2_source: z.string().trim().max(500, 'Не длиннее 500 символов').optional(),
    analog3_source: z.string().trim().max(500, 'Не длиннее 500 символов').optional(),
    factory_price: money.optional(),
    bargain_pct: z.number({ error: 'Выберите коэффициент торга' }),
    car_class: z.enum(CAR_CLASSES, { error: 'Выберите класс автомобиля' }),
    car_length_m: z
      .number()
      .min(MIN_CAR_LENGTH_M, 'Не меньше 2 м')
      .max(MAX_CAR_LENGTH_M, 'Не больше 12 м')
      .optional(),
    is_local: z.boolean(),
    usage_type: z.enum(USAGE_TYPES),
    region_type: z.enum(REGION_TYPES),
    parts_discontinued: z.boolean(),
    prior_accidents: z.boolean(),
    many_owners: z.boolean(),
    economic_wear_pct: z
      .number()
      .min(0, 'Не меньше 0%')
      .max(MAX_ECONOMIC_WEAR_PCT, `Не больше ${MAX_ECONOMIC_WEAR_PCT}% (п. 66)`),
    manual_wear_pct: z.number().optional(),
    wear_condition: z
      .enum(Object.keys(CONDITION_SCALE) as [ConditionKey, ...ConditionKey[]])
      .optional(),
  })
  .superRefine((d, ctx) => {
    const issue = (path: string, message: string) =>
      ctx.addIssue({ code: 'custom', path: [path], message });

    for (const n of [1, 2, 3] as const) {
      const price = d[`analog${n}_price`];
      const km = d[`analog${n}_mileage`];
      if (price > 0 && price < MIN_ANALOG_PRICE) {
        issue(`analog${n}_price`, 'Слишком низкая цена: проверьте, не перепутаны ли цена и пробег');
      }
      if (km > MAX_ANALOG_MILEAGE) {
        issue(`analog${n}_mileage`, 'Слишком большой пробег: проверьте, не перепутаны ли поля');
      }
      if (price > 0 && km <= 0) issue(`analog${n}_mileage`, 'Укажите пробег аналога');
    }

    if (d.production_status === 'Снят с производства') {
      const year = new Date().getFullYear();
      if (!d.production_stop_year) {
        issue('production_stop_year', 'Укажите год снятия с производства');
      } else if (d.production_stop_year < 1950 || d.production_stop_year > year) {
        issue('production_stop_year', `Год от 1950 до ${year}`);
      }
    } else {
      const required = minAnalogs(false, d.is_local);
      const filled = [1, 2, 3].filter((n) => d[`analog${n}_price` as 'analog1_price'] > 0).length;
      if (filled < required) {
        const firstEmpty = [1, 2, 3].find((n) => !(d[`analog${n}_price` as 'analog1_price'] > 0));
        issue(
          `analog${firstEmpty ?? 1}_price`,
          `Для модели в производстве нужно не меньше ${required} аналогов`,
        );
      }
      if (!d.factory_price || d.factory_price <= 0) {
        issue('factory_price', 'Укажите цену нового автомобиля');
      }
    }
    if (d.factory_price && d.factory_price > 0 && d.factory_price < MIN_ANALOG_PRICE) {
      issue('factory_price', 'Слишком низкая цена: укажите сумму в сумах полностью');
    }

    if (d.manual_wear_pct !== undefined) {
      if (!d.wear_condition) {
        issue('wear_condition', 'Выберите техническое состояние');
      } else {
        const [min, max] = CONDITION_SCALE[d.wear_condition];
        if (d.manual_wear_pct < Math.max(min, MIN_MANUAL_WEAR_PCT) || d.manual_wear_pct > max) {
          issue(
            'manual_wear_pct',
            `Для этого состояния износ от ${Math.max(min, MIN_MANUAL_WEAR_PCT)} до ${max}%`,
          );
        }
      }
      if (d.manual_wear_pct > MAX_PHYSICAL_WEAR_PCT) {
        issue('manual_wear_pct', `Не больше ${MAX_PHYSICAL_WEAR_PCT}%`);
      }
    }
  });

export type Step3FormData = z.infer<typeof step3Schema>;
