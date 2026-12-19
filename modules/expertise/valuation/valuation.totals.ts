/**
 * Итоги заключения: рыночная стоимость, износ, надбавка к работам и общая
 * сумма ущерба. Связывает сохранённые поля заключения с формулами MBS-15
 * из `valuation.mbs15.ts`. Чистые функции — те же на сервере и на экране.
 */

import { tqyTable } from './valuation.data.js';
import { computeTqy, EMPTY_TQY, type TqyData, type TqyResult } from './valuation.tqy.js';
import {
  CAR_CLASSES,
  type CarClass,
  computeValuation,
  DEFAULT_REGION,
  REGION_TYPES,
  type RegionType,
  USAGE_TYPES,
  type UsageType,
  type Valuation,
  type ValuationInput,
} from './valuation.mbs15.js';

type ReportRow = Record<string, unknown>;

export interface TotalsCollections {
  repairWorksList: { price: number | string | null }[];
  paintWorksList: {
    paintHours?: number | null;
    paintPrice: number | string | null;
    polishPrice: number | string | null;
  }[];
  sparePartsList: { price: number | string | null; qty: number | null }[];
  materialsList: { price: number | string | null; qty: number | null }[];
}

export interface ReportTotals {
  valuation: Valuation;
  averagePrice: number;
  marketPrice: number;
  repairTotal: number;
  /** Надбавка к ремонтным работам, % (окраска не входит). */
  laborMarkupPct: number;
  laborMarkupSum: number;
  paintTotal: number;
  /** Ремонт + окраска без надбавки. */
  worksSubtotal: number;
  /** Ремонт + надбавка + окраска. */
  worksTotal: number;
  sparePartsTotal: number;
  sparePartsWithWear: number;
  materialsTotal: number;
  /** УТС (MBS-15 п. 88–100); `null` — эксперт её не заполнял. */
  tqy: TqyResult | null;
  /** Сумма УТС, входящая в итог, сум. */
  tqyAmount: number;
  grandTotal: number;
}

/** Модель снята с производства (значение поля шага 3). */
export const PRODUCTION_STOPPED = 'Снят с производства';
/** Неисправный одометр (значение поля шага 2). */
export const ODOMETER_FAULTY = 'Неисправен';

const numOrNull = (v: unknown): number | null => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const oneOf = <T extends string>(
  list: readonly T[],
  v: unknown,
  fallback: T,
): T => (list.includes(v as T) ? (v as T) : fallback);

/** Поля заключения → вход формул MBS-15. */
export function valuationInputFromReport(report: ReportRow): ValuationInput {
  const date = report.reportDate;
  return {
    carYear: numOrNull(report.carYear),
    valuationDate:
      date instanceof Date ? date : date ? new Date(String(date)) : null,
    bodyType: (report.bodyType as string | null) ?? null,
    odometerFaulty: report.odometerStatus === ODOMETER_FAULTY,
    mileageKm: numOrNull(report.mileage),
    productionStopped: report.productionStatus === PRODUCTION_STOPPED,
    productionStopYear: numOrNull(report.productionStopYear),
    analogPrices: [
      report.analog1Price,
      report.analog2Price,
      report.analog3Price,
    ].map(numOrNull),
    bargainPct: numOrNull(report.bargainPct),
    newPrice: numOrNull(report.factoryPrice),
    carClass: CAR_CLASSES.includes(report.carClass as CarClass)
      ? (report.carClass as CarClass)
      : null,
    lengthM: numOrNull(report.carLengthM),
    isLocal: report.isLocal !== false,
    usage: oneOf<UsageType>(USAGE_TYPES, report.usageType, 'private'),
    region: oneOf<RegionType>(REGION_TYPES, report.regionType, DEFAULT_REGION),
    partsDiscontinued: report.partsDiscontinued === true,
    priorAccidents: report.priorAccidents === true,
    manyOwners: report.manyOwners === true,
    economicWearPct: numOrNull(report.economicWearPct) ?? 0,
    manualPhysicalWearPct: numOrNull(report.manualWearPct),
  };
}

/** Отметки УТС из `reports.tqy`; `null`, если эксперт их не заполнял. */
export function tqyDataFromReport(report: ReportRow): TqyData | null {
  const raw = report.tqy as Partial<TqyData> | null | undefined;
  if (!raw || typeof raw !== 'object') return null;
  return {
    ...EMPTY_TQY,
    ...raw,
    disassembly: { ...EMPTY_TQY.disassembly, ...(raw.disassembly ?? {}) },
  };
}

/** Окрашиваемые элементы по умолчанию: строки окраски шага 4 с часами или суммой. */
export function paintedElementsOf(
  paintWorksList: TotalsCollections['paintWorksList'],
): number {
  return paintWorksList.filter(
    (w) => Number(w.paintHours) > 0 || Number(w.paintPrice) > 0,
  ).length;
}

const sum = <T>(items: T[], pick: (item: T) => number) =>
  items.reduce((acc, item) => acc + (pick(item) || 0), 0);

/** Все суммы заключения. Округление до целых сумов. */
export function computeReportTotals(
  report: ReportRow,
  collections: TotalsCollections,
): ReportTotals {
  const valuation = computeValuation(valuationInputFromReport(report));

  const repairTotal = sum(collections.repairWorksList, (w) => Number(w.price));
  const paintTotal = sum(
    collections.paintWorksList,
    (w) => Number(w.paintPrice) + Number(w.polishPrice),
  );
  const laborMarkupPct = valuation.laborMarkupPct;
  const laborMarkupSum = Math.round((repairTotal * laborMarkupPct) / 100);
  const worksSubtotal = repairTotal + paintTotal;
  const worksTotal = worksSubtotal + laborMarkupSum;

  const sparePartsTotal = sum(
    collections.sparePartsList,
    (p) => Number(p.price) * (p.qty || 0),
  );
  const sparePartsWithWear = Math.round(
    sparePartsTotal * (1 - valuation.partsWearPct / 100),
  );
  const materialsTotal = Math.round(
    sum(collections.materialsList, (m) => Number(m.price) * (m.qty || 0)),
  );

  const tqyData = tqyDataFromReport(report);
  const tqy = tqyData
    ? computeTqy(tqyTable(), {
        ...tqyData,
        paintedElements:
          tqyData.paintedElements ??
          paintedElementsOf(collections.paintWorksList),
        carValue: valuation.market.marketPrice,
        ageYears: valuation.ageYears,
        wearPct: valuation.vehicleWearPct,
        // Решение эксперта: UzAuto — совместное предприятие, импорт — иностранные;
        // окраска учитывается до 5 лет (п. 97).
        foreignOrJointVenture: true,
      })
    : null;
  const tqyAmount = tqy?.applicable ? (tqy.amount ?? 0) : 0;

  return {
    valuation,
    averagePrice: valuation.market.averagePrice ?? 0,
    marketPrice: valuation.market.marketPrice ?? 0,
    repairTotal,
    laborMarkupPct,
    laborMarkupSum,
    paintTotal,
    worksSubtotal,
    worksTotal,
    sparePartsTotal,
    sparePartsWithWear,
    materialsTotal,
    tqy,
    tqyAmount,
    grandTotal: worksTotal + sparePartsWithWear + materialsTotal + tqyAmount,
  };
}
