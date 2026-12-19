/**
 * Данные заключения (всё, что эксперт вносит по делу, кроме клиента, суммы за заключение и статуса): автомобиль, оценка по
 * MBS-15, повреждения, работы по нормам, запчасти, материалы, УТС. Один вид данных и для сервера (хранит, пересчитывает суммы),
 * и для экрана (форма и живой расчёт итогов) — чистый код, часть общей папки `valuation`.
 */
import { type CarClass, type ConditionKey, type RegionType, type UsageType } from './valuation.mbs15.js';
import { computeReportTotals, type ReportTotals } from './valuation.totals.js';
import type { TqyData } from './valuation.tqy.js';
import { paintAmount, workAmount, type WorkKind } from './valuation.works.js';
import type { NormColumn } from './valuation.types.js';

export interface Analog {
  mileage: number | null;
  price: number | null;
  /** Откуда взята цена (ссылка или название площадки) */
  source: string;
}

/** Повреждение при осмотре: часть, вид (текст для документа) и уточнение */
export interface Damage {
  part: string;
  damage: string;
  note?: string;
}

/** Работа с нормо-часами (или ручной суммой, если часов нет). Сумму с часами считает `repriceDetails` */
export interface WorkRow {
  name: string;
  kind: WorkKind;
  hours: number | null;
  qty: number;
  /** Номер параграфа сборника норм, если работа выбрана из него */
  normN: number | null;
  price: number;
}

export interface PaintRow {
  name: string;
  paintHours: number | null;
  polishHours: number | null;
  paintPrice: number;
  polishPrice: number;
}

export interface PartRow {
  name: string;
  qty: number;
  price: number;
}

export interface MaterialRow {
  name: string;
  qty: number;
  unit: string;
  price: number;
}

export interface HourlySource {
  name: string;
  rate: number | null;
}

export interface CaseDetails {
  // Автомобиль
  carColor: string;
  bodyType: string;
  techPassport: string;
  techPassportPlace: string;
  odometerStatus: string;
  engineNumber: string;
  manufacturer: string;
  modification: string;
  equipment: string;
  seats: number | null;
  doors: number | null;
  engineVolume: number | null;
  enginePower: number | null;
  engineCylinders: number | null;
  paintType: string;
  transmissionType: string;
  /** Фотоаппарат, которым сняты повреждения (печатается в акте осмотра) */
  cameraModel: string;
  passportMatch: boolean | null;
  // Оценка
  /** Дата оценки; пусто — дата приёма дела */
  valuationOn: string | null;
  productionStatus: string;
  productionStopYear: number | null;
  analogs: Analog[];
  factoryPrice: number | null;
  bargainPct: number | null;
  carClass: CarClass | null;
  carLengthM: number | null;
  isLocal: boolean | null;
  usageType: UsageType | null;
  regionType: RegionType | null;
  partsDiscontinued: boolean | null;
  priorAccidents: boolean | null;
  manyOwners: boolean | null;
  economicWearPct: number | null;
  manualWearPct: number | null;
  wearCondition: ConditionKey | null;
  // Повреждения, работы, запчасти, материалы
  hourlyRate: number | null;
  hourlySources: HourlySource[];
  normColumn: NormColumn | null;
  tqy: TqyData | null;
  damages: Damage[];
  works: WorkRow[];
  paint: PaintRow[];
  parts: PartRow[];
  materials: MaterialRow[];
}

export const EMPTY_DETAILS: CaseDetails = {
  carColor: '',
  bodyType: '',
  techPassport: '',
  techPassportPlace: '',
  odometerStatus: '',
  engineNumber: '',
  manufacturer: '',
  modification: '',
  equipment: '',
  seats: null,
  doors: null,
  engineVolume: null,
  enginePower: null,
  engineCylinders: null,
  paintType: '',
  transmissionType: '',
  cameraModel: '',
  passportMatch: null,
  valuationOn: null,
  productionStatus: '',
  productionStopYear: null,
  analogs: [],
  factoryPrice: null,
  bargainPct: null,
  carClass: null,
  carLengthM: null,
  isLocal: null,
  usageType: null,
  regionType: null,
  partsDiscontinued: null,
  priorAccidents: null,
  manyOwners: null,
  economicWearPct: null,
  manualWearPct: null,
  wearCondition: null,
  hourlyRate: null,
  hourlySources: [],
  normColumn: null,
  tqy: null,
  damages: [],
  works: [],
  paint: [],
  parts: [],
  materials: [],
};

/** Сохранённые данные (возможно, неполные или от старой версии) → полный вид с пустыми значениями по умолчанию */
export function fillDetails(raw: Partial<CaseDetails> | null | undefined): CaseDetails {
  return { ...EMPTY_DETAILS, ...(raw ?? {}) };
}

/**
 * Суммы работ с нормо-часами пересчитываются от нормо-часа дела: часы × количество × нормо-час (окраска и полировка — часы ×
 * нормо-час). Строки без часов (ручная сумма) не меняются. Сервер — единственный источник сумм: присланные клиентом цены
 * таких строк перезаписываются; экран делает тот же пересчёт для живого показа.
 */
export function repriceDetails(d: CaseDetails): CaseDetails {
  const rate = d.hourlyRate;
  return {
    ...d,
    works: d.works.map((w) => (w.hours === null ? w : { ...w, price: workAmount(w.hours, w.qty, rate) })),
    paint: d.paint.map((p) => ({
      ...p,
      paintPrice: p.paintHours === null ? p.paintPrice : paintAmount(p.paintHours, rate),
      polishPrice: p.polishHours === null ? p.polishPrice : paintAmount(p.polishHours, rate),
    })),
  };
}

/** Что нужно знать о самом деле для итогов: поля автомобиля из карточки дела */
export interface CaseBase {
  carYear: number | null;
  mileage: number | null;
  receivedOn: string;
}

/** Итоги заключения по данным дела: рыночная стоимость, износ, надбавка, работы, запчасти с износом, материалы, УТС, общий ущерб */
export function totalsOf(base: CaseBase, details: CaseDetails): ReportTotals {
  const d = repriceDetails(details);
  const analog = (i: number) => d.analogs[i]?.price ?? null;
  const report = {
    carYear: base.carYear,
    reportDate: d.valuationOn ?? base.receivedOn,
    bodyType: d.bodyType || null,
    odometerStatus: d.odometerStatus,
    mileage: base.mileage,
    productionStatus: d.productionStatus,
    productionStopYear: d.productionStopYear,
    analog1Price: analog(0),
    analog2Price: analog(1),
    analog3Price: analog(2),
    bargainPct: d.bargainPct,
    factoryPrice: d.factoryPrice,
    carClass: d.carClass,
    carLengthM: d.carLengthM,
    isLocal: d.isLocal,
    usageType: d.usageType,
    regionType: d.regionType,
    partsDiscontinued: d.partsDiscontinued,
    priorAccidents: d.priorAccidents,
    manyOwners: d.manyOwners,
    economicWearPct: d.economicWearPct,
    manualWearPct: d.manualWearPct,
    tqy: d.tqy,
  };
  return computeReportTotals(report, {
    repairWorksList: d.works.map((w) => ({ price: w.price })),
    paintWorksList: d.paint.map((p) => ({ paintHours: p.paintHours, paintPrice: p.paintPrice, polishPrice: p.polishPrice })),
    sparePartsList: d.parts.map((p) => ({ price: p.price, qty: p.qty })),
    materialsList: d.materials.map((m) => ({ price: m.price, qty: m.qty })),
  });
}
