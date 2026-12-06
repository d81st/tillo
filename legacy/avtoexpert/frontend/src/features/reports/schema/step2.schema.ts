import { z } from 'zod';
import {
  detectPlateKind,
  ENGINE_NUMBER_RE,
  ownerNameError,
  PLATE_KINDS,
  plateError,
  TECH_PASSPORT_RE,
  VIN_RE,
} from '@/features/reports/lib/vehicleIds';

/** Пробег больше этого почти наверняка введён с ошибкой (и не примет сервер). */
export const MAX_MILEAGE = 5_000_000;

/** Необязательные числа шага 2: те же границы, что на сервере. */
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

export const step2Schema = z
  .object({
    // 2.1 — Данные автомобиля
    car_model: z
      .string()
      .trim()
      .min(1, 'Укажите модель автомобиля')
      .max(100, 'Не длиннее 100 символов'),
    car_year: z.number({ error: 'Выберите год выпуска' }),
    car_color: z.string().trim().min(1, 'Выберите цвет из списка или впишите свой').max(50),
    body_type: z.string().min(1, 'Выберите тип кузова'),
    license_plate: z.string().max(15, 'Не длиннее 15 символов'),
    /** Вид госномера: только для проверки формата, на сервер не уходит. */
    plate_kind: z.enum(PLATE_KINDS).optional(),

    // 2.2 — Данные владельца
    owner_name: z.string().max(255, 'Не длиннее 255 символов'),
    tech_passport: z
      .string()
      .trim()
      .min(1, 'Укажите серию и номер техпаспорта')
      .regex(
        TECH_PASSPORT_RE,
        'Серия из 2–3 латинских букв и номер из 6–7 цифр, например AAF 1234567',
      ),
    tech_passport_place: z
      .string()
      .trim()
      .min(1, 'Укажите, кем выдан техпаспорт')
      .max(255, 'Не длиннее 255 символов'),

    // 2.3 — Технические данные
    // Обязателен только при исправном одометре (см. superRefine ниже).
    mileage: z
      .number()
      .min(0)
      .max(MAX_MILEAGE, 'Слишком большой пробег: проверьте, не лишний ли ноль')
      .optional(),
    odometer_status: z.enum(['Исправен', 'Неисправен'], {
      error: 'Выберите статус одометра',
    }),
    vin_code: z
      .string()
      .min(1, 'Укажите VIN-код')
      .length(17, 'VIN должен содержать 17 символов')
      .regex(VIN_RE, 'Только латинские буквы и цифры; буквы I, O и Q в VIN не используются'),
    engine_number: z
      .string()
      .trim()
      .regex(ENGINE_NUMBER_RE, 'Латинские буквы и цифры, как в техпаспорте')
      .or(z.literal(''))
      .optional(),

    // 2.4 — Внешний осмотр
    transmission_type: z.string().min(1, 'Выберите тип трансмиссии'),
    camera_model: z.string().trim().max(255, 'Не длиннее 255 символов').optional(),
    passport_match: z.boolean(),

    // 2.5 — Дополнительно (MBS-15, п. 605.15), всё необязательно
    manufacturer: z.string().trim().max(100, 'Не длиннее 100 символов').optional(),
    modification: z.string().trim().max(100, 'Не длиннее 100 символов').optional(),
    equipment: z.string().trim().max(100, 'Не длиннее 100 символов').optional(),
    seats: z
      .number()
      .int('Целое число')
      .min(MIN_SEATS, 'От 1')
      .max(MAX_SEATS, 'Не больше 60')
      .optional(),
    doors: z
      .number()
      .int('Целое число')
      .min(MIN_DOORS, 'От 1')
      .max(MAX_DOORS, 'Не больше 6')
      .optional(),
    engine_volume: z
      .number()
      .int('В кубических сантиметрах, целое число')
      .min(MIN_ENGINE_VOLUME, 'От 500 см³')
      .max(MAX_ENGINE_VOLUME, 'Не больше 10 000 см³')
      .optional(),
    engine_power: z
      .number()
      .int('Целое число')
      .min(MIN_ENGINE_POWER, 'От 20 л.с.')
      .max(MAX_ENGINE_POWER, 'Не больше 1000 л.с.')
      .optional(),
    engine_cylinders: z
      .number()
      .int('Целое число')
      .min(MIN_ENGINE_CYLINDERS, 'От 1')
      .max(MAX_ENGINE_CYLINDERS, 'Не больше 16')
      .optional(),
    paint_type: z.string().trim().max(50, 'Не длиннее 50 символов').optional(),
  })
  .superRefine((d, ctx) => {
    const plate = plateError(d.license_plate, d.plate_kind ?? detectPlateKind(d.license_plate));
    if (plate) ctx.addIssue({ code: 'custom', path: ['license_plate'], message: plate });
    const owner = ownerNameError(d.owner_name);
    if (owner) ctx.addIssue({ code: 'custom', path: ['owner_name'], message: owner });
    if (d.odometer_status === 'Исправен' && !(d.mileage && d.mileage > 0)) {
      ctx.addIssue({ code: 'custom', path: ['mileage'], message: 'Укажите показания одометра' });
    }
  });

export type Step2FormData = z.infer<typeof step2Schema>;
