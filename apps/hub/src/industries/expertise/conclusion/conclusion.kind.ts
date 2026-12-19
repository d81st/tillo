import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { SERVER_SRC } from '../../../paths.js';
import type { DocumentField, DocumentKind } from '../../../core/documents/index.js';
import { EMPTY_DETAILS, fillDetails, repriceDetails, totalsOf, type CaseDetails } from '../valuation/index.js';
import { PHOTO_BOX, PHOTO_SLOTS, buildScope, type ConclusionCase } from './conclusion.scope.js';

export const CONCLUSION_KIND = 'expertise_conclusion';

/** Стандартный бланк: заключение на узбекском (образец AvtoExpert Pro). Лежит рядом с кодом и копируется в сборку (scripts/copy-migrations.mjs) */
const defaultTemplate = () => readFile(join(SERVER_SRC, 'industries', 'expertise', 'templates', 'conclusion.docx')).catch(() => null);

const row = (key: string, label: string) => ({ key, label });

/** Метки бланка для подсказки автору шаблона (в Word пишется в фигурных скобках) */
const FIELDS: DocumentField[] = [
  { key: 'report_number', label: 'Номер дела (заключения)' },
  { key: 'report_date', label: 'Дата заключения (2026 йил 11-май)' },
  { key: 'application_date', label: 'Дата приёма дела' },
  { key: 'report_year', label: 'Год заключения' },
  { key: 'expert_name', label: 'ФИО эксперта' },
  { key: 'owner_name', label: 'Владелец автомобиля' },
  { key: 'car_model', label: 'Марка и модель' },
  { key: 'car_year', label: 'Год выпуска' },
  { key: 'car_color', label: 'Цвет' },
  { key: 'body_type', label: 'Тип кузова' },
  { key: 'license_plate', label: 'Госномер' },
  { key: 'vin_code', label: 'VIN' },
  { key: 'engine_number', label: 'Номер двигателя' },
  { key: 'transmission_type', label: 'Коробка передач (по-узбекски)' },
  { key: 'camera_model', label: 'Фотоаппарат, которым снят автомобиль' },
  { key: 'tech_passport', label: 'Техпаспорт' },
  { key: 'tech_passport_place', label: 'Кем выдан техпаспорт' },
  { key: 'mileage', label: 'Пробег, цифрой' },
  { key: 'mileage_text', label: 'Пробег с «км» или «-» при неисправном одометре' },
  { key: 'odometer_status', label: 'Состояние одометра' },
  { key: 'years_in_use', label: 'Лет в эксплуатации' },
  { key: 'production_status', label: 'Выпускается ли модель (по-узбекски)' },
  { key: 'manufacturer', label: 'Изготовитель' },
  { key: 'modification_text', label: 'Модификация и комплектация' },
  { key: 'engine_specs', label: 'Двигатель: объём, мощность, цилиндры' },
  { key: 'seats_doors_text', label: 'Места и двери' },
  { key: 'paint_type', label: 'Тип покраски' },
  { key: 'analog1_price', label: 'Аналоги 1–3: цена (analog2_price, analog3_price), пробег (analogN_mileage), источник (analogN_source_text)' },
  { key: 'average_price', label: 'Средняя цена аналогов' },
  { key: 'bargain_pct', label: 'Коэффициент торга, %' },
  { key: 'market_price', label: 'Рыночная стоимость' },
  { key: 'factory_price', label: 'Цена нового автомобиля' },
  { key: 'vehicle_wear_pct', label: 'Износ автомобиля, %' },
  { key: 'physical_wear_pct', label: 'Физический износ, % (ещё: physical_wear_calc_pct, physical_wear_note, functional_wear_pct, economic_wear_pct, m1_pct…m4_pct, base_wear_pct, annual_wear_pct, mileage_wear_pct, region_coef)' },
  { key: 'hourly_rate', label: 'Нормо-час, сум' },
  { key: 'norms_model', label: 'Чьи нормы времени применены' },
  { key: 'repair_total', label: 'Итого по ремонту' },
  { key: 'paint_total', label: 'Итого по окраске' },
  { key: 'labor_markup_sum', label: 'Надбавка к работам (labor_markup_pct — процент, works_subtotal, works_total, works_total_label)' },
  { key: 'spare_parts_total', label: 'Запчасти (spare_parts_with_wear — с износом, parts_wear_pct, parts_wear_note)' },
  { key: 'materials_total', label: 'Материалы, итого' },
  { key: 'tqy_amount', label: 'УТС: сумма (tqy_pct, tqy_car_value, tqy_term, tqy_reason)' },
  { key: 'grand_total', label: 'Общая сумма ущерба' },
  { key: 'grand_total_words', label: 'Общая сумма прописью (по-узбекски)' },
  { key: 'paint_parts', label: 'Окраска: элементы (paint_hours, paint_sum); полировка — polish_parts, polish_hours, polish_sum, polish_idx' },
  { key: 'damages', label: 'Акт осмотра — повторяющиеся строки', rows: [row('idx', '№'), row('part', 'Часть'), row('damage', 'Повреждение')] },
  { key: 'removal_works', label: 'Работы «Ечиб – ўрнатиш» — строки', rows: [row('idx', '№'), row('part_name', 'Название'), row('hours', 'Н/с'), row('qty', 'Сони'), row('price', 'Нархи'), row('sum', 'Сумма')] },
  { key: 'repair_works', label: 'Работы «Таъмирлаш» (ремонт, геометрия) — строки, поля те же', rows: [row('idx', '№'), row('part_name', 'Название'), row('hours', 'Н/с'), row('qty', 'Сони'), row('price', 'Нархи'), row('sum', 'Сумма')] },
  { key: 'spare_parts', label: 'Запчасти — строки', rows: [row('idx', '№'), row('name', 'Название'), row('qty', 'Сони'), row('price', 'Нархи'), row('sum', 'Сумма')] },
  { key: 'materials', label: 'Материалы — строки, поля те же', rows: [row('idx', '№'), row('name', 'Название'), row('qty', 'Количество с единицей'), row('price', 'Нархи'), row('sum', 'Сумма')] },
  { key: 'tqy_lines', label: 'УТС по элементам — строки', rows: [row('idx', '№'), row('label', 'Элемент'), row('pct', '%')] },
  { key: 'photo_1', label: 'Фото 1–6: {%photo_1}…{%photo_6} вставляют картинку, {caption_1}…{caption_6} — подписи' },
];

/** Условия: абзац или строка печатается, только если значение истинно (`{#имя}…{/имя}`; наоборот — `{^имя}…{/имя}`) */
const CONDITIONS =
  'odometer_faulty, has_analog1…3, has_market, has_wear, wear_by_price, wear_combined, has_markup, has_paint, has_polish, has_tqy, tqy_not_applicable, has_manufacturer, has_modification, has_engine_specs, has_paint_type, has_seats_doors';
FIELDS.push({ key: 'has_wear', label: `Условия: ${CONDITIONS}` });

/** Образец данных: по нему проверяется загруженный шаблон и собирается пробный документ */
export function sampleParts() {
  const c: ConclusionCase = { number: '5-1/12/26', receivedOn: '2026-12-05', reportedOn: null, carModel: 'Chevrolet Nexia', carYear: 2012, plate: '01A123BC', vin: 'KL1SF69YD7B123456', mileage: 142_000, ownerName: 'Иванов Иван', expertName: 'Эксперт Образцов' };
  const analog = (price: number, mileage: number) => ({ price, mileage, source: 'olx.uz' });
  const d: CaseDetails = repriceDetails(
    fillDetails({
      ...EMPTY_DETAILS,
      carColor: 'Белый',
      bodyType: 'Седан',
      techPassport: 'AAF 0123456',
      techPassportPlace: 'ГАИ Ташкент',
      odometerStatus: 'Исправен',
      transmissionType: 'МКПП',
      cameraModel: 'Canon EOS 250D',
      engineNumber: 'F16D3 1234567',
      manufacturer: 'UzAuto Motors',
      modification: '1.6',
      seats: 5,
      doors: 4,
      engineVolume: 1598,
      enginePower: 109,
      engineCylinders: 4,
      paintType: 'Металлик',
      productionStatus: 'В производстве',
      analogs: [analog(98_000_000, 120_000), analog(95_000_000, 150_000), analog(101_000_000, 130_000)],
      factoryPrice: 150_000_000,
      bargainPct: 95,
      carClass: 'B',
      isLocal: true,
      hourlyRate: 120_000,
      hourlySources: [{ name: 'Samavtotexxizmat', rate: 120_000 }],
      damages: [{ part: 'Бампер передний', damage: 'Трещина', note: 'слева' }, { part: 'Капот', damage: 'Вмятина' }],
      works: [
        { name: 'Бампер передний — снятие и установка', kind: 'removal', hours: 1.2, qty: 1, normN: null, price: 0 },
        { name: 'Капот — ремонт', kind: 'repair', hours: 3, qty: 1, normN: null, price: 0 },
      ],
      paint: [{ name: 'Капот', paintHours: 2, polishHours: 0.5, paintPrice: 0, polishPrice: 0 }],
      parts: [{ name: 'Бампер передний', qty: 1, price: 1_800_000 }],
      materials: [{ name: 'Грунтовка', qty: 0.6, unit: 'кг', price: 90_000 }],
    }),
  );
  const t = totalsOf({ carYear: c.carYear, mileage: c.mileage, receivedOn: c.receivedOn }, d);
  return { c, d, t, photos: Array.from({ length: PHOTO_SLOTS }, (_, i) => ({ caption: i === 0 ? 'Вид спереди' : '', bytes: null })) };
}

function sample() {
  const { c, d, t, photos } = sampleParts();
  return buildScope(c, d, t, photos);
}

export const conclusionKind: DocumentKind = {
  key: CONCLUSION_KIND,
  label: 'Заключение автоэкспертизы',
  module: 'expertise',
  fields: FIELDS,
  sample: sample(),
  imageBox: PHOTO_BOX,
  defaultTemplate,
};
