import type { Step1Data, Step2Data, Step3Data } from '../types';
import { computeValuation, type Valuation } from './valuation';

/** Расчёт по MBS-15 из данных мастера; `null`, пока шаг 3 не заполнен. */
export function valuationFromForm(
  step1: Step1Data | null | undefined,
  step2: Step2Data | null | undefined,
  step3: Step3Data | null | undefined,
): Valuation | null {
  if (!step3) return null;
  const date = step1?.report_date ? new Date(step1.report_date) : null;
  return computeValuation({
    carYear: step2?.car_year ?? null,
    valuationDate: date && !Number.isNaN(date.getTime()) ? date : null,
    bodyType: step2?.body_type ?? null,
    odometerFaulty: step2?.odometer_status === 'Неисправен',
    mileageKm: step2?.mileage ?? null,
    productionStopped: step3.production_status === 'Снят с производства',
    productionStopYear: step3.production_stop_year ?? null,
    analogPrices: [step3.analog1_price, step3.analog2_price, step3.analog3_price],
    bargainPct: step3.bargain_pct ?? null,
    newPrice: step3.factory_price ?? null,
    carClass: step3.car_class ?? null,
    lengthM: step3.car_length_m ?? null,
    isLocal: step3.is_local,
    usage: step3.usage_type,
    region: step3.region_type,
    partsDiscontinued: step3.parts_discontinued,
    priorAccidents: step3.prior_accidents,
    manyOwners: step3.many_owners,
    economicWearPct: step3.economic_wear_pct ?? 0,
    manualPhysicalWearPct: step3.manual_wear_pct ?? null,
  });
}
