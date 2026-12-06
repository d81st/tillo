/**
 * Declarative completeness rules for a report. A report is "complete" when
 * every required field holds a value, at least one damage is listed (акт
 * осмотра), at least one repair work exists and at least {@link PHOTO_MIN}
 * photo is uploaded.
 * `null`, `undefined` and `''` count as empty; `0` is a valid value.
 *
 * Some fields depend on the valuation case (MBS-15): a model still in
 * production needs analogs, the new-car price and the bargaining coefficient;
 * a discontinued model needs the year it left production; the mileage is
 * required only with a working odometer. A discontinued model with TQY
 * (утрата товарной стоимости) entered needs analogs for the market value.
 */
import {
  ODOMETER_FAULTY,
  PRODUCTION_STOPPED,
  tqyDataFromReport,
} from './reports.totals.js';
import { minAnalogs } from './reports.valuation.js';
import { TECH_PASSPORT_RE, VIN_RE } from './reports.vehicle.js';

type ReportRow = Record<string, unknown>;
/** `photoCount` проверяется, только когда передан (сервис передаёт всегда). */
type Collections = { repairWorksList: unknown[]; photoCount?: number };

/** Без фото повреждений заключение не согласуют: нужно хотя бы одно. */
export const PHOTO_MIN = 1;

export type ReportStatus = 'incomplete' | 'complete';
export const REPORT_STATUSES = ['incomplete', 'complete'] as const;

const filled = (v: unknown) => v !== null && v !== undefined && v !== '';

/** Required fields: [report row key, label returned to the client]. */
export const REQUIRED_FIELDS: readonly (readonly [string, string])[] = [
  ['expertId', 'expert_id'],
  ['reportNumber', 'report_number'],
  ['reportDate', 'report_date'],
  ['applicationDate', 'application_date'],
  ['carModel', 'car_model'],
  ['carYear', 'car_year'],
  ['carColor', 'car_color'],
  ['bodyType', 'body_type'],
  ['licensePlate', 'license_plate'],
  // Два слова в ФИО проверяются при сохранении. Уже записанное короткое
  // имя остаётся заполненным.
  ['ownerName', 'owner_name'],
  ['techPassport', 'tech_passport'],
  ['techPassportPlace', 'tech_passport_place'],
  ['odometerStatus', 'odometer_status'],
  ['vinCode', 'vin_code'],
  ['productionStatus', 'production_status'],
  ['carClass', 'car_class'],
  ['hourlyRate', 'hourly_rate'],
];

const positive = (v: unknown) => filled(v) && Number(v) > 0;

// Нижняя граница цены (1 000 000 сум) и потолок пробега аналога (2 000 000 км)
// проверяются при сохранении. Уже записанные меньшая цена и больший пробег
// по-прежнему считаются заполненными.
const analogCount = (report: ReportRow) =>
  [1, 2, 3].filter(
    (n) =>
      positive(report[`analog${n}Price`]) &&
      filled(report[`analog${n}Mileage`]),
  ).length;

/** Эксперт отметил для УТС хотя бы одно действие (элемент, окраску, разборку, геометрию). */
function tqyEntered(report: ReportRow): boolean {
  const t = tqyDataFromReport(report);
  if (!t || t.excluded) return false;
  const d = t.disassembly;
  return (
    t.elements.length > 0 ||
    t.fullPaint ||
    (t.paintedElements ?? 0) > 0 ||
    d.full ||
    d.front ||
    d.rear ||
    t.geometry !== null
  );
}

/**
 * Заполненные, но неверные значения считаются незаполненными: иначе мусор
 * («FFFFY66554» в техпаспорте, нулевой пробег или нормо-час) давал бы статус
 * «Заполнено» и документ.
 */
function invalidValues(report: ReportRow): string[] {
  const bad: string[] = [];
  // Уже записанный строчный VIN остаётся заполненным: новые сохранения
  // пишут заглавные, а старые строки в базе не переписываем.
  if (
    filled(report.vinCode) &&
    !VIN_RE.test(String(report.vinCode).toUpperCase())
  )
    bad.push('vin_code');
  // Строчный техпаспорт из старых строк остаётся заполненным, если после
  // подъёма регистра он подходит под формат. Новые сохранения пишут заглавные.
  if (
    filled(report.techPassport) &&
    !TECH_PASSPORT_RE.test(String(report.techPassport).toUpperCase())
  ) {
    bad.push('tech_passport');
  }
  // Нижняя граница 1 000 сум проверяется при сохранении. Уже записанный
  // меньший нормо-час остаётся заполненным.
  if (filled(report.hourlyRate) && !positive(report.hourlyRate))
    bad.push('hourly_rate');
  return bad;
}

/** Fields required only in some valuation cases. */
function conditionalMissing(report: ReportRow): string[] {
  const missing: string[] = [];
  if (report.odometerStatus !== ODOMETER_FAULTY && !positive(report.mileage)) {
    missing.push('mileage');
  }
  if (report.productionStatus === PRODUCTION_STOPPED) {
    if (!filled(report.productionStopYear))
      missing.push('production_stop_year');
    // УТС считается от рыночной стоимости: без аналогов её не определить.
    if (tqyEntered(report) && analogCount(report) < minAnalogs(true, true)) {
      missing.push('analogs');
    }
    return missing;
  }
  const required = minAnalogs(false, report.isLocal !== false);
  if (analogCount(report) < required) missing.push('analogs');
  // Цена ниже 1 000 000 сум отклоняется при сохранении. Уже записанная
  // меньшая цена нового автомобиля остаётся заполненной.
  if (!positive(report.factoryPrice)) missing.push('factory_price');
  if (!filled(report.bargainPct)) missing.push('bargain_pct');
  return missing;
}

/** Labels of unfilled fields; an empty array means the report is complete. */
export function missingFields(
  report: ReportRow,
  collections?: Collections,
): string[] {
  const missing = [
    ...REQUIRED_FIELDS.filter(([key]) => !filled(report[key])).map(
      ([, label]) => label,
    ),
    ...invalidValues(report),
    ...conditionalMissing(report),
  ];
  // Акт осмотра: в документе фраза «…қуйидаги жадвалда келтирилган қисмлари
  // шкастланганлиги аниқланди:» — без списка повреждений она пустая.
  if (!Array.isArray(report.damages) || report.damages.length === 0) {
    missing.push('damages');
  }
  if (collections && collections.repairWorksList.length === 0) {
    missing.push('repair_works');
  }
  if (
    collections?.photoCount !== undefined &&
    collections.photoCount < PHOTO_MIN
  ) {
    missing.push('photos');
  }
  return [...new Set(missing)];
}

export const isReportComplete = (report: ReportRow, collections: Collections) =>
  missingFields(report, collections).length === 0;

export const statusFor = (
  report: ReportRow,
  collections: Collections,
): ReportStatus =>
  isReportComplete(report, collections) ? 'complete' : 'incomplete';
