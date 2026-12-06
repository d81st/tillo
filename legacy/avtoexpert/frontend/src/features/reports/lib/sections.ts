/**
 * Разделы заключения (они же шаги мастера) и какие обязательные поля сервера
 * (`missing` из `completeness.ts`) к ним относятся.
 */
export interface ReportSection {
  step: 1 | 2 | 3 | 4 | 5;
  title: string;
  /** Короткое название для телефона. */
  short: string;
  hint: string;
  fields: readonly string[];
}

export const SECTIONS: readonly ReportSection[] = [
  {
    step: 1,
    title: 'Основное',
    short: 'Основное',
    hint: 'Эксперт, номер и даты',
    fields: ['expert_id', 'report_number', 'report_date', 'application_date'],
  },
  {
    step: 2,
    title: 'Машина и владелец',
    short: 'Машина',
    hint: 'Модель, госномер, VIN, техпаспорт',
    fields: [
      'car_model',
      'car_year',
      'car_color',
      'body_type',
      'license_plate',
      'owner_name',
      'tech_passport',
      'tech_passport_place',
      'mileage',
      'odometer_status',
      'vin_code',
    ],
  },
  {
    step: 3,
    title: 'Оценка',
    short: 'Оценка',
    hint: 'Аналоги, цена нового, износ',
    fields: [
      'production_status',
      'production_stop_year',
      'analogs',
      'factory_price',
      'bargain_pct',
      'car_class',
    ],
  },
  {
    step: 4,
    title: 'Ремонт и УТС',
    short: 'Ремонт',
    hint: 'Повреждения, работы, запчасти, УТС',
    fields: ['damages', 'hourly_rate', 'repair_works'],
  },
  {
    step: 5,
    title: 'Фото и документ',
    short: 'Фото',
    hint: 'Фотографии и скачивание',
    fields: ['photos'],
  },
];

/** Понятные названия полей из `missing` сервера. */
export const FIELD_LABELS: Record<string, string> = {
  expert_id: 'эксперт',
  report_number: 'номер заключения',
  report_date: 'дата заключения',
  application_date: 'дата заявления',
  car_model: 'марка автомобиля',
  car_year: 'год выпуска',
  car_color: 'цвет',
  body_type: 'тип кузова',
  license_plate: 'госномер',
  owner_name: 'владелец',
  tech_passport: 'техпаспорт',
  tech_passport_place: 'кем выдан техпаспорт',
  mileage: 'пробег',
  odometer_status: 'состояние одометра',
  vin_code: 'VIN',
  production_status: 'статус производства',
  analogs: 'аналоги',
  factory_price: 'цена нового автомобиля',
  bargain_pct: 'коэффициент торга',
  production_stop_year: 'год снятия с производства',
  car_class: 'класс автомобиля',
  hourly_rate: 'стоимость нормо-часа',
  damages: 'повреждения при осмотре',
  repair_works: 'работы (снятие-установка или ремонт)',
  photos: 'фото повреждений (хотя бы одно)',
};

export const fieldLabel = (field: string) => FIELD_LABELS[field] ?? field;

/** Незаполненные поля по разделам: шаг → поля. */
export function missingBySection(missing: readonly string[]): Record<number, string[]> {
  const result: Record<number, string[]> = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  for (const field of missing) {
    const section = SECTIONS.find((s) => s.fields.includes(field)) ?? SECTIONS[0];
    result[section.step]?.push(field);
  }
  return result;
}

/** Первый раздел, где что-то не заполнено; `null`, если всё заполнено. */
export function firstIncompleteStep(missing: readonly string[]): number | null {
  const by = missingBySection(missing);
  return SECTIONS.find((s) => (by[s.step]?.length ?? 0) > 0)?.step ?? null;
}
