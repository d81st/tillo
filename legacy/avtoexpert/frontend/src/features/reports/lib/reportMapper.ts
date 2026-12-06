import { carModelInfo } from '@/constants/carModels';
import type {
  Damage,
  HourlySource,
  Material,
  PaintWork,
  RepairWork,
  Report,
  ReportPhoto,
  SparePart,
  Step1Data,
  Step2Data,
  Step3Data,
  Step4Data,
  Step5Data,
} from '../types';
import { EMPTY_TQY, type TqyData } from './tqy';
import {
  CAR_CLASSES,
  CONDITION_SCALE,
  type ConditionKey,
  DEFAULT_REGION,
  REGION_TYPES,
  USAGE_TYPES,
} from './valuation';
import { detectPlateKind } from './vehicleIds';
import { NORM_COLUMNS, type NormColumn, WORK_KINDS, type WorkKind, workAmount } from './works';

function field<T>(obj: Record<string, unknown>, snake: string, camel: string): T | undefined {
  return (obj[snake] ?? obj[camel]) as T | undefined;
}

function toDateString(value: unknown): string {
  if (!value) return '';
  if (typeof value === 'string') return value.split('T')[0];
  return new Date(value as string).toISOString().split('T')[0];
}

export function mapReportToStep1(report: Record<string, unknown>): Step1Data {
  return {
    expert_id: field<string>(report, 'expert_id', 'expertId') || '',
    report_number: field<string>(report, 'report_number', 'reportNumber') || '',
    report_date: toDateString(field(report, 'report_date', 'reportDate')),
    application_date: toDateString(field(report, 'application_date', 'applicationDate')),
  };
}

export function mapReportToStep2(report: Record<string, unknown>): Step2Data | null {
  const carModel = field<string>(report, 'car_model', 'carModel');
  if (!carModel) return null;

  const licensePlate = field<string>(report, 'license_plate', 'licensePlate') || '';
  return {
    car_model: carModel,
    car_year: field<number>(report, 'car_year', 'carYear') || new Date().getFullYear(),
    car_color: field<string>(report, 'car_color', 'carColor') || '',
    body_type: field<string>(report, 'body_type', 'bodyType') || '',
    license_plate: licensePlate,
    plate_kind: detectPlateKind(licensePlate),
    owner_name: field<string>(report, 'owner_name', 'ownerName') || '',
    tech_passport: field<string>(report, 'tech_passport', 'techPassport') || '',
    tech_passport_place: field<string>(report, 'tech_passport_place', 'techPassportPlace') ?? '',
    mileage: field<number>(report, 'mileage', 'mileage') || 0,
    odometer_status:
      (field<string>(
        report,
        'odometer_status',
        'odometerStatus',
      ) as Step2Data['odometer_status']) || 'Исправен',
    vin_code: field<string>(report, 'vin_code', 'vinCode') || '',
    engine_number: field<string>(report, 'engine_number', 'engineNumber') ?? '',
    transmission_type: field<string>(report, 'transmission_type', 'transmissionType') || '',
    camera_model: field<string>(report, 'camera_model', 'cameraModel') ?? '',
    passport_match: field<boolean>(report, 'passport_match', 'passportMatch') ?? true,
    manufacturer: field<string>(report, 'manufacturer', 'manufacturer') ?? '',
    modification: field<string>(report, 'modification', 'modification') ?? '',
    equipment: field<string>(report, 'equipment', 'equipment') ?? '',
    seats: numOrUndef(field(report, 'seats', 'seats')),
    doors: numOrUndef(field(report, 'doors', 'doors')),
    engine_volume: numOrUndef(field(report, 'engine_volume', 'engineVolume')),
    engine_power: numOrUndef(field(report, 'engine_power', 'enginePower')),
    engine_cylinders: numOrUndef(field(report, 'engine_cylinders', 'engineCylinders')),
    paint_type: field<string>(report, 'paint_type', 'paintType') ?? '',
  };
}

/** Начальные значения шага 3 с подсказками по модели автомобиля. */
export function defaultStep3(carModel?: string | null): Step3Data {
  const info = carModelInfo(carModel);
  return {
    production_status: 'В производстве',
    production_stop_year: undefined,
    analog1_mileage: 0,
    analog1_price: 0,
    analog2_mileage: 0,
    analog2_price: 0,
    analog3_mileage: 0,
    analog3_price: 0,
    factory_price: undefined,
    bargain_pct: 95,
    car_class: info?.carClass,
    car_length_m: info?.lengthM,
    is_local: info?.isLocal ?? true,
    usage_type: 'private',
    region_type: DEFAULT_REGION,
    parts_discontinued: false,
    prior_accidents: false,
    many_owners: false,
    economic_wear_pct: 0,
    manual_wear_pct: undefined,
    wear_condition: undefined,
  };
}

const oneOf = <T extends string>(list: readonly T[], v: unknown): T | undefined =>
  list.includes(v as T) ? (v as T) : undefined;
const numOrUndef = (v: unknown): number | undefined =>
  v === null || v === undefined || v === '' ? undefined : Number(v);

export function mapReportToStep3(report: Record<string, unknown>): Step3Data | null {
  const productionStatus = field<string>(report, 'production_status', 'productionStatus');
  const analog1Price = field<number>(report, 'analog1_price', 'analog1Price');
  const carClass = field<string>(report, 'car_class', 'carClass');
  if (!productionStatus && !analog1Price && !carClass) return null;

  const defaults = defaultStep3(field<string>(report, 'car_model', 'carModel'));
  const bool = (snake: string, camel: string, fallback: boolean) => {
    const v = field<boolean>(report, snake, camel);
    return typeof v === 'boolean' ? v : fallback;
  };

  return {
    production_status:
      (productionStatus as Step3Data['production_status']) || defaults.production_status,
    production_stop_year: numOrUndef(field(report, 'production_stop_year', 'productionStopYear')),
    analog1_mileage: field<number>(report, 'analog1_mileage', 'analog1Mileage') || 0,
    analog1_price: analog1Price || 0,
    analog2_mileage: field<number>(report, 'analog2_mileage', 'analog2Mileage') || 0,
    analog2_price: field<number>(report, 'analog2_price', 'analog2Price') || 0,
    analog3_mileage: field<number>(report, 'analog3_mileage', 'analog3Mileage') || 0,
    analog3_price: field<number>(report, 'analog3_price', 'analog3Price') || 0,
    analog1_source: field<string>(report, 'analog1_source', 'analog1Source') ?? '',
    analog2_source: field<string>(report, 'analog2_source', 'analog2Source') ?? '',
    analog3_source: field<string>(report, 'analog3_source', 'analog3Source') ?? '',
    factory_price: numOrUndef(field(report, 'factory_price', 'factoryPrice')),
    bargain_pct: numOrUndef(field(report, 'bargain_pct', 'bargainPct')) ?? defaults.bargain_pct,
    car_class: oneOf(CAR_CLASSES, carClass) ?? defaults.car_class,
    car_length_m: numOrUndef(field(report, 'car_length_m', 'carLengthM')) ?? defaults.car_length_m,
    is_local: bool('is_local', 'isLocal', defaults.is_local),
    usage_type: oneOf(USAGE_TYPES, field(report, 'usage_type', 'usageType')) ?? defaults.usage_type,
    region_type:
      oneOf(REGION_TYPES, field(report, 'region_type', 'regionType')) ?? defaults.region_type,
    parts_discontinued: bool('parts_discontinued', 'partsDiscontinued', false),
    prior_accidents: bool('prior_accidents', 'priorAccidents', false),
    many_owners: bool('many_owners', 'manyOwners', false),
    economic_wear_pct: numOrUndef(field(report, 'economic_wear_pct', 'economicWearPct')) ?? 0,
    manual_wear_pct: numOrUndef(field(report, 'manual_wear_pct', 'manualWearPct')),
    wear_condition: oneOf(
      Object.keys(CONDITION_SCALE) as ConditionKey[],
      field(report, 'wear_condition', 'wearCondition'),
    ),
  };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** СТО для нормо-часа с сервера. */
function mapHourlySources(raw: unknown): HourlySource[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((w): w is { name: string; rate?: unknown } => typeof w?.name === 'string')
    .map((w) => ({ name: w.name, rate: numOrUndef(w.rate) }));
}

/** Отметки УТС с сервера; недостающие поля — по умолчанию. */
function mapTqy(raw: unknown): TqyData | null {
  if (!raw || typeof raw !== 'object') return null;
  const t = raw as Partial<TqyData>;
  return {
    ...EMPTY_TQY,
    ...t,
    elements: Array.isArray(t.elements) ? t.elements : [],
    disassembly: { ...EMPTY_TQY.disassembly, ...(t.disassembly ?? {}) },
  };
}

/** Нормо-часы строки; у старых строк без часов — из суммы (сумма / нормо-час). */
function hoursOf(hours: unknown, price: unknown, rate: number): number {
  const h = numOrUndef(hours);
  if (h !== undefined) return h;
  const p = Number(price) || 0;
  return rate > 0 ? round2(p / rate) : 0;
}

function mapRepairWork(raw: Record<string, unknown>, rate: number): RepairWork {
  const kind = field<string>(raw, 'kind', 'kind');
  return {
    part_name: field<string>(raw, 'part_name', 'partName') || '',
    kind: (WORK_KINDS as readonly string[]).includes(kind ?? '') ? (kind as WorkKind) : 'repair',
    hours: hoursOf(field(raw, 'hours', 'hours'), field(raw, 'price', 'price'), rate),
    qty: Number(field(raw, 'qty', 'qty')) || 1,
    norm_n: numOrUndef(field(raw, 'norm_n', 'normN')) ?? null,
  };
}

function mapPaintWork(raw: Record<string, unknown>, rate: number): PaintWork {
  return {
    part_name: field<string>(raw, 'part_name', 'partName') || '',
    paint_hours: hoursOf(
      field(raw, 'paint_hours', 'paintHours'),
      field(raw, 'paint_price', 'paintPrice'),
      rate,
    ),
    polish_hours: hoursOf(
      field(raw, 'polish_hours', 'polishHours'),
      field(raw, 'polish_price', 'polishPrice'),
      rate,
    ),
  };
}

function mapSparePart(raw: Record<string, unknown>): SparePart {
  return {
    name: field<string>(raw, 'name', 'name') || '',
    qty: field<number>(raw, 'qty', 'qty') || 1,
    price: field<number>(raw, 'price', 'price') || 0,
  };
}

function mapMaterial(raw: Record<string, unknown>): Material {
  return {
    name: field<string>(raw, 'name', 'name') || '',
    qty: Number(field<number>(raw, 'qty', 'qty')) || 1,
    unit: field<string>(raw, 'unit', 'unit') ?? '',
    price: field<number>(raw, 'price', 'price') || 0,
  };
}

/** Повреждения из `reports.damages`: только строки с частью и видом. */
function mapDamages(value: unknown): Damage[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((d): d is Record<string, unknown> => Boolean(d) && typeof d === 'object')
    .map((d) => ({
      part: typeof d.part === 'string' ? d.part : '',
      damage: typeof d.damage === 'string' ? d.damage : '',
      note: typeof d.note === 'string' ? d.note : '',
    }));
}

export function mapReportToStep4(report: Record<string, unknown>): Step4Data | null {
  const hourlyRate = field<number>(report, 'hourly_rate', 'hourlyRate') ?? 0;
  const rows = (key: string) => (report[key] as Record<string, unknown>[] | undefined) ?? [];
  const damages = mapDamages(report.damages);
  // Раздел начинают с осмотра: повреждения бывают введены раньше нормо-часа.
  if (!hourlyRate && damages.length === 0 && rows('repair_works').length === 0) return null;
  const repairWorks = rows('repair_works').map((w) => mapRepairWork(w, hourlyRate));
  const paintWorks = rows('paint_works').map((w) => mapPaintWork(w, hourlyRate));
  const normColumn = field<string>(report, 'norm_column', 'normColumn');
  const spareParts =
    (report.spare_parts as Record<string, unknown>[] | undefined)?.map(mapSparePart) || [];
  const materials =
    (report.materials as Record<string, unknown>[] | undefined)?.map(mapMaterial) || [];

  return {
    hourly_rate: hourlyRate,
    norm_column: (NORM_COLUMNS as readonly string[]).includes(normColumn ?? '')
      ? (normColumn as NormColumn)
      : null,
    hourly_sources: mapHourlySources(report.hourly_sources ?? report.hourlySources),
    tqy: mapTqy(report.tqy),
    damages,
    repair_works: repairWorks,
    paint_works: paintWorks,
    spare_parts: spareParts,
    materials: materials,
  };
}

export function mapPhotosToStep5(photos: ReportPhoto[]): Step5Data {
  return { photos };
}

export function hydrateFormFromReport(report: Record<string, unknown>): {
  step1: Step1Data;
  step2: Step2Data | null;
  step3: Step3Data | null;
  step4: Step4Data | null;
  step5: Step5Data;
  currentStep: number;
} {
  return {
    step1: mapReportToStep1(report),
    step2: mapReportToStep2(report),
    step3: mapReportToStep3(report),
    step4: mapReportToStep4(report),
    step5: { photos: [] },
    currentStep: field<number>(report, 'current_step', 'currentStep') || 1,
  };
}

export function toApiStep2(data: Step2Data): Record<string, unknown> {
  return {
    carModel: data.car_model,
    carYear: data.car_year,
    carColor: data.car_color,
    bodyType: data.body_type,
    licensePlate: data.license_plate,
    ownerName: data.owner_name,
    techPassport: data.tech_passport,
    techPassportPlace: data.tech_passport_place,
    mileage: data.mileage,
    odometerStatus: data.odometer_status,
    vinCode: data.vin_code,
    engineNumber: data.engine_number,
    transmissionType: data.transmission_type,
    cameraModel: data.camera_model,
    passportMatch: data.passport_match,
    // Пустое значение очищает поле на сервере.
    manufacturer: data.manufacturer || null,
    modification: data.modification || null,
    equipment: data.equipment || null,
    seats: data.seats ?? null,
    doors: data.doors ?? null,
    engineVolume: data.engine_volume ?? null,
    enginePower: data.engine_power ?? null,
    engineCylinders: data.engine_cylinders ?? null,
    paintType: data.paint_type || null,
  };
}

export function toApiStep3(data: Step3Data): Record<string, unknown> {
  return {
    productionStatus: data.production_status,
    analog1Mileage: data.analog1_mileage,
    analog1Price: data.analog1_price,
    analog2Mileage: data.analog2_mileage,
    analog2Price: data.analog2_price,
    analog3Mileage: data.analog3_mileage,
    analog3Price: data.analog3_price,
    analog1Source: data.analog1_source || null,
    analog2Source: data.analog2_source || null,
    analog3Source: data.analog3_source || null,
    factoryPrice: data.factory_price,
    // `null` очищает необязательные поля на сервере.
    productionStopYear: data.production_stop_year ?? null,
    bargainPct: data.bargain_pct,
    carClass: data.car_class ?? null,
    carLengthM: data.car_length_m ?? null,
    isLocal: data.is_local,
    usageType: data.usage_type,
    regionType: data.region_type,
    partsDiscontinued: data.parts_discontinued,
    priorAccidents: data.prior_accidents,
    manyOwners: data.many_owners,
    economicWearPct: data.economic_wear_pct,
    manualWearPct: data.manual_wear_pct ?? null,
    wearCondition: data.wear_condition ?? null,
  };
}

export function toApiStep4(data: Step4Data): Record<string, unknown> {
  return {
    hourly_rate: data.hourly_rate,
    norm_column: data.norm_column ?? null,
    hourly_sources: (data.hourly_sources ?? []).map((w) => ({
      name: w.name,
      rate: w.rate ?? null,
    })),
    tqy: data.tqy ?? null,
    damages: (data.damages ?? []).map((d) => ({
      part: d.part,
      damage: d.damage,
      ...(d.note?.trim() ? { note: d.note } : {}),
    })),
    // Суммы для наглядности; сервер пересчитывает их по нормо-часам сам.
    repair_works: data.repair_works.map((work) => ({
      part_name: work.part_name,
      kind: work.kind,
      hours: work.hours,
      qty: work.qty,
      norm_n: work.norm_n ?? null,
      price: workAmount(work.hours, work.qty, data.hourly_rate),
    })),
    paint_works: data.paint_works.map((work) => ({
      part_name: work.part_name,
      paint_hours: work.paint_hours || null,
      polish_hours: work.polish_hours || null,
      paint_price: workAmount(work.paint_hours, 1, data.hourly_rate),
      polish_price: workAmount(work.polish_hours, 1, data.hourly_rate),
    })),
    spare_parts: data.spare_parts,
    materials: data.materials,
  };
}

export function toApiAutosave(params: {
  step2?: Step2Data | null;
  step3?: Step3Data | null;
  step4?: Step4Data | null;
}): Record<string, unknown> {
  const payload: Record<string, unknown> = {};

  if (params.step2) {
    Object.assign(payload, toApiStep2(params.step2));
  }
  if (params.step3) {
    Object.assign(payload, toApiStep3(params.step3));
  }
  if (params.step4) {
    Object.assign(payload, toApiStep4(params.step4));
  }

  return payload;
}

export function normalizeReport(report: Record<string, unknown>): Report {
  return {
    id: field<string>(report, 'id', 'id') || '',
    status: (field<string>(report, 'status', 'status') as Report['status']) || 'incomplete',
    current_step: field<number>(report, 'current_step', 'currentStep') || 1,
    expert_id: field<string>(report, 'expert_id', 'expertId') || '',
    report_number: field<string>(report, 'report_number', 'reportNumber') || '',
    report_date: toDateString(field(report, 'report_date', 'reportDate')),
    application_date: toDateString(field(report, 'application_date', 'applicationDate')),
    created_at: toDateString(field(report, 'created_at', 'createdAt')),
    updated_at: toDateString(field(report, 'updated_at', 'updatedAt')),
    car_model: field<string>(report, 'car_model', 'carModel') || undefined,
    license_plate: field<string>(report, 'license_plate', 'licensePlate') || undefined,
    owner_name: field<string>(report, 'owner_name', 'ownerName') || undefined,
    edited_after_issue: field<boolean>(report, 'edited_after_issue', 'editedAfterIssue') === true,
    issued_at: field<string>(report, 'issued_at', 'issuedAt') || undefined,
    content_changed_at:
      field<string>(report, 'content_changed_at', 'contentChangedAt') || undefined,
  };
}
