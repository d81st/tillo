/**
 * Оценка автомобиля по Национальному стандарту оценки №15 «Оценка транспортных
 * средств» (MBS-15, методика, зарегистрирована Минюстом 05.06.2025, №3487-2).
 *
 * Чистые функции без доступа к базе и без чужих импортов. Это ЕДИНСТВЕННЫЙ исходник формул: сервер считает итоги
 * заключения, экран — живой расчёт в форме, оба подключают этот файл (экран — по псевдониму
 * общая папка `valuation/`, см. `docs/archive/EXPERTISE_PLAN.md`). В AvtoExpert Pro здесь были две копии, которые правили руками.
 * Проверка — общие золотые примеры `fixtures/valuation-cases.json` (проверены вручную по методике и образцам заключений).
 *
 * Ссылки «п. N» и «прил. N» указывают на пункты и приложения методики.
 */

// --- Справочники ---

/** Класс легкового автомобиля по прил. 8, табл. 1 (по длине кузова). */
export const CAR_CLASSES = [
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'SUV1',
  'SUV2',
  'MPV',
] as const;
export type CarClass = (typeof CAR_CLASSES)[number];

/**
 * Среднегодовой износ И2, % (прил. 8, табл. 1, колонка «импорт, UZ-DEU, GM Uzb,
 * UzAuto»). Колонка «СССР, СНГ, РФ» к нашему парку не относится.
 */
export const ANNUAL_WEAR_PCT: Record<CarClass, number> = {
  A: 8.0,
  B: 6.0,
  C: 5.8,
  D: 5.5,
  E: 5.2,
  F: 4.9,
  SUV1: 5.2,
  SUV2: 4.9,
  MPV: 5.8,
};

/** Тип населённого пункта эксплуатации → коэффициент A (прил. 7). */
export const REGION_TYPES = [
  'lt50k',
  '50k_200k',
  '200k_1m',
  '1m_4m',
  'gt4m',
] as const;
export type RegionType = (typeof REGION_TYPES)[number];
export const REGION_COEF: Record<RegionType, number> = {
  lt50k: 1.0,
  '50k_200k': 1.025,
  '200k_1m': 1.05,
  '1m_4m': 1.075,
  gt4m: 1.1,
};
/** Самарканд: от 200 тыс. до 1 млн жителей. */
export const DEFAULT_REGION: RegionType = '200k_1m';

/** Кто эксплуатирует автомобиль: влияет на среднегодовой пробег (прил. 9). */
export const USAGE_TYPES = ['private', 'company', 'taxi'] as const;
export type UsageType = (typeof USAGE_TYPES)[number];

/** Вид кузова для таблицы среднегодового пробега (прил. 9, табл. 1). */
export type BodyKind = 'closed' | 'suv' | 'pickup' | 'mpv' | 'coupe' | 'open';

/** Тип кузова из формы (шаг 2) → вид кузова для прил. 9. */
export function bodyKindOf(bodyType: string | null | undefined): BodyKind {
  const t = (bodyType ?? '').toLowerCase();
  if (t.includes('внедорожник') || t.includes('кроссовер') || t.includes('suv'))
    return 'suv';
  if (t.includes('пикап')) return 'pickup';
  if (t.includes('микроавтобус') || t.includes('минивэн')) return 'mpv';
  if (t.includes('купе')) return 'coupe';
  if (t.includes('кабриолет')) return 'open';
  return 'closed';
}

/** [до 5 лет, 5–12 лет импорт, 5–12 лет местные, 12+ импорт, 12+ местные], тыс. км. */
type MileageRow = readonly [number, number, number, number, number];
type MileageBand = { maxLength: number; row: MileageRow };

const INF = Number.POSITIVE_INFINITY;

/** Прил. 9, табл. 1. Нижняя граница длины включается в следующую полосу. */
const AVG_MILEAGE_TABLE: Record<
  Exclude<BodyKind, 'pickup' | 'coupe' | 'open'>,
  MileageBand[]
> = {
  closed: [
    { maxLength: 3.6, row: [16.1, 14.1, 11.2, 13.4, 10.7] },
    { maxLength: 4.0, row: [16.5, 14.9, 12.8, 14.2, 12.1] },
    { maxLength: 4.5, row: [19.5, 17.6, 14.4, 16.5, 13.6] },
    { maxLength: 4.8, row: [22.6, 19.9, 14.7, 18.7, 13.9] },
    { maxLength: 5.0, row: [24.8, 22.0, 15.5, 20.9, 14.7] },
    { maxLength: INF, row: [25.5, 22.1, 22.1, 21.5, 15.2] },
  ],
  // У внедорожников «до 5 лет» здесь значение для импорта, для местных —
  // SUV_UNDER5_LOCAL.
  suv: [
    { maxLength: 4.1, row: [17.0, 16.3, 13.5, 15.9, 12.8] },
    { maxLength: 4.6, row: [21.0, 18.8, 14.5, 17.7, 13.8] },
    { maxLength: INF, row: [21.9, 19.5, 14.5, 18.8, 13.8] },
  ],
  mpv: [
    { maxLength: 4.1, row: [18.7, 16.9, 16.9, 16.5, 16.5] },
    { maxLength: 4.6, row: [22.4, 20.4, 20.4, 19.3, 19.3] },
    { maxLength: INF, row: [25.0, 22.3, 22.3, 21.0, 21.0] },
  ],
};
/** Внедорожники до 5 лет, местного производства (прил. 9). */
const SUV_UNDER5_LOCAL: number[] = [14.1, 15.1, 15.1];

const FLAT_MILEAGE: Record<'pickup' | 'coupe' | 'open', MileageRow> = {
  pickup: [23.0, 20.0, 16.0, 17.6, 14.8],
  coupe: [18.0, 16.9, 16.9, 16.0, 16.0],
  open: [15.9, 15.8, 15.8, 15.0, 15.0],
};

/** Юрлица — 35 тыс. км, такси — 90 тыс. км в год (прил. 9, примечание). */
const USAGE_MILEAGE: Record<Exclude<UsageType, 'private'>, number> = {
  company: 35,
  taxi: 90,
};

export interface MileageNormInput {
  bodyKind: BodyKind;
  lengthM: number | null;
  ageYears: number;
  isLocal: boolean;
  usage: UsageType;
}

/** Среднегодовой пробег Псрг, тыс. км (прил. 9). */
export function averageAnnualMileageK(input: MileageNormInput): number {
  if (input.usage !== 'private') return USAGE_MILEAGE[input.usage];
  const { bodyKind, ageYears, isLocal } = input;
  const length = input.lengthM ?? 4.4;

  let row: MileageRow;
  let suvBandIndex = -1;
  if (bodyKind === 'pickup' || bodyKind === 'coupe' || bodyKind === 'open') {
    row = FLAT_MILEAGE[bodyKind];
  } else {
    const bands = AVG_MILEAGE_TABLE[bodyKind];
    const index = bands.findIndex((b) => length < b.maxLength);
    const band = bands[index === -1 ? bands.length - 1 : index];
    if (!band) throw new Error('mileage table is empty');
    row = band.row;
    if (bodyKind === 'suv')
      suvBandIndex = index === -1 ? bands.length - 1 : index;
  }

  if (ageYears < 5) {
    if (bodyKind === 'suv' && isLocal) {
      return SUV_UNDER5_LOCAL[suvBandIndex] ?? row[0];
    }
    return row[0];
  }
  if (ageYears < 12) return isLocal ? row[2] : row[1];
  return isLocal ? row[4] : row[3];
}

// --- Возраст ---

/** Полных лет эксплуатации на дату оценки (по годам, как в заключениях). */
export function ageInYears(
  carYear: number | null | undefined,
  valuationDate: Date | null | undefined,
): number {
  if (!carYear) return 0;
  const year = (valuationDate ?? new Date()).getFullYear();
  return Math.max(0, year - carYear);
}

// --- Износ ---

const round2 = (n: number) => Math.round(n * 100) / 100;
const clamp = (n: number, min: number, max: number) =>
  Math.min(max, Math.max(min, n));

/** Предел физического износа эксплуатируемого автомобиля (п. 70). */
export const MAX_PHYSICAL_WEAR_PCT = 90;
/** Выше этого порога эксперт вправе скорректировать износ (п. 68). */
export const MANUAL_WEAR_THRESHOLD_PCT = 50;
/** Скорректированный износ не может быть ниже (п. 68). */
export const MIN_MANUAL_WEAR_PCT = 35;
/** Износ запчастей выше 50% принимается равным 50% (п. 86). */
export const MAX_PARTS_WEAR_PCT = 50;
/** У новых автомобилей износ до 10% на запчасти не применяется (п. 70). */
export const NEW_CAR_WEAR_PCT = 10;
/** Экономический износ не больше 20% (п. 66). */
export const MAX_ECONOMIC_WEAR_PCT = 20;

/** Шкала технического состояния (прил. 10): ключ → допустимый износ, %. */
export const CONDITION_SCALE = {
  new: [0, 10],
  very_good: [10, 35],
  good: [35, 50],
  satisfactory: [50, 60],
  conditional: [60, 70],
  poor: [70, 80],
  limited: [80, 90],
} as const satisfies Record<string, readonly [number, number]>;
export type ConditionKey = keyof typeof CONDITION_SCALE;

export interface PhysicalWearInput {
  carClass: CarClass;
  ageYears: number;
  /** Фактический пробег, км; `null` при неисправном одометре (Ик = 0). */
  mileageKm: number | null;
  avgAnnualMileageK: number;
  region: RegionType;
}

export interface PhysicalWear {
  /** И2, % в год. */
  annualPct: number;
  /** Иб = И2 × Дф. */
  basePct: number;
  /** Ик — поправка на отклонение пробега от среднего. */
  mileagePct: number;
  /** A — коэффициент региона. */
  regionCoef: number;
  /** Ифиз = (Иб + Ик) × A, не больше 90%. */
  pct: number;
  /** Расчёт упёрся в предел 90%. */
  capped: boolean;
}

/** Естественный физический износ (п. 62). */
export function physicalWear(input: PhysicalWearInput): PhysicalWear {
  const annualPct = ANNUAL_WEAR_PCT[input.carClass];
  const basePct = annualPct * input.ageYears;
  let mileagePct = 0;
  if (input.mileageKm !== null) {
    const normKm = input.avgAnnualMileageK * 1000 * input.ageYears;
    const deviationKm = input.mileageKm - normKm;
    const perThousand = deviationKm > 0 ? 0.25 : 0.1;
    mileagePct = (perThousand * deviationKm) / 1000;
  }
  const regionCoef = REGION_COEF[input.region];
  const raw = (basePct + mileagePct) * regionCoef;
  return {
    annualPct,
    basePct: round2(basePct),
    mileagePct: round2(mileagePct),
    regionCoef,
    pct: round2(clamp(raw, 0, MAX_PHYSICAL_WEAR_PCT)),
    capped: raw > MAX_PHYSICAL_WEAR_PCT,
  };
}

export interface FunctionalWearInput {
  productionStopped: boolean;
  /** Год снятия модели с производства. */
  stopYear: number | null;
  valuationYear: number;
  /** М2: прекращён выпуск запчастей. */
  partsDiscontinued: boolean;
  /** М3: автомобиль раньше попадал в ДТП. */
  priorAccidents: boolean;
  /** М4: больше трёх владельцев по документам. */
  manyOwners: boolean;
}

export interface FunctionalWear {
  /** Тсн — лет с момента снятия с производства. */
  yearsSinceStop: number;
  m1: number;
  m2: number;
  m3: number;
  m4: number;
  pct: number;
}

/** Функциональный (моральный) износ М = М1 + М2 + М3 + М4 (п. 65). */
export function functionalWear(input: FunctionalWearInput): FunctionalWear {
  const yearsSinceStop =
    input.productionStopped && input.stopYear
      ? Math.max(0, input.valuationYear - input.stopYear)
      : 0;
  // Отдельная величина: вложенный «?:» в одной строке форматировщики
  // двух пакетов печатают со скобками и без, и копии разъезжаются.
  const m1SinceStop = yearsSinceStop <= 10 ? 2 * yearsSinceStop : 20;
  const m1 = input.productionStopped ? m1SinceStop : 0;
  const m2 = input.partsDiscontinued ? 20 : 0;
  const m3 = input.priorAccidents ? 5 : 0;
  const m4 = input.manyOwners ? 5 : 0;
  return { yearsSinceStop, m1, m2, m3, m4, pct: m1 + m2 + m3 + m4 };
}

/** Накопленный износ И = (1 − (1−Ифиз)(1−Иф)(1−Иэк)) × 100, меньше 100% (п. 57). */
export function combinedWearPct(
  physicalPct: number,
  functionalPct: number,
  economicPct: number,
): number {
  const keep =
    (1 - physicalPct / 100) *
    (1 - functionalPct / 100) *
    (1 - clamp(economicPct, 0, MAX_ECONOMIC_WEAR_PCT) / 100);
  return round2(clamp((1 - keep) * 100, 0, 99.99));
}

/** Износ по ценам И = (Цнов − Цоц) / Цнов × 100, меньше 100% (п. 59). */
export function priceWearPct(newPrice: number, marketPrice: number): number {
  if (newPrice <= 0) return 0;
  return round2(clamp(((newPrice - marketPrice) / newPrice) * 100, 0, 99.99));
}

// --- Рыночная стоимость ---

/** Минимум аналогов для сравнительного подхода (MBS-15, п. 605.23). */
export function minAnalogs(
  productionStopped: boolean,
  isLocal: boolean,
): number {
  return productionStopped || !isLocal ? 2 : 3;
}

export interface MarketValue {
  /** Цены заполненных аналогов. */
  prices: number[];
  averagePrice: number | null;
  /** Бсот = среднее × коэффициент торга. */
  marketPrice: number | null;
}

/** Средняя цена аналогов и рыночная стоимость с учётом торга. */
export function marketValue(
  analogPrices: (number | null | undefined)[],
  bargainPct: number | null | undefined,
  requiredAnalogs: number,
): MarketValue {
  const prices = analogPrices.map((p) => Number(p) || 0).filter((p) => p > 0);
  if (prices.length < requiredAnalogs || prices.length === 0) {
    return { prices, averagePrice: null, marketPrice: null };
  }
  const averagePrice = Math.round(
    prices.reduce((s, p) => s + p, 0) / prices.length,
  );
  const bargain = Number(bargainPct) || 100;
  return {
    prices,
    averagePrice,
    marketPrice: Math.round((averagePrice * bargain) / 100),
  };
}

// --- Надбавка к нормам времени ---

/**
 * Надбавка к нормам времени для машин старше 5 лет (Нормы времени
 * «Узавтотеххизмат», 2013, общие указания): свыше 5 до 8 лет — 10%,
 * свыше 8 лет — 20%. На окраску не распространяется.
 */
export function laborMarkupPct(ageYears: number): number {
  if (ageYears > 8) return 20;
  if (ageYears > 5) return 10;
  return 0;
}

// --- Сводный расчёт ---

export interface ValuationInput {
  carYear: number | null;
  valuationDate: Date | null;
  bodyType: string | null;
  odometerFaulty: boolean;
  mileageKm: number | null;
  productionStopped: boolean;
  productionStopYear: number | null;
  analogPrices: (number | null | undefined)[];
  bargainPct: number | null;
  newPrice: number | null;
  carClass: CarClass | null;
  lengthM: number | null;
  isLocal: boolean;
  usage: UsageType;
  region: RegionType;
  partsDiscontinued: boolean;
  priorAccidents: boolean;
  manyOwners: boolean;
  economicWearPct: number;
  /** Скорректированный экспертом физический износ (п. 68), если задан. */
  manualPhysicalWearPct: number | null;
}

export interface Valuation {
  ageYears: number;
  avgAnnualMileageK: number;
  /** Пробег по методике (при неисправном одометре), км. */
  mileageByMethodKm: number;
  market: MarketValue;
  requiredAnalogs: number;
  physical: PhysicalWear | null;
  /** Физический износ после корректировки экспертом. */
  physicalPct: number | null;
  functional: FunctionalWear;
  economicPct: number;
  /** Способ определения износа автомобиля. */
  wearMethod: 'price' | 'combined' | null;
  /** Износ автомобиля, %. */
  vehicleWearPct: number | null;
  /** Износ, применяемый к запчастям, %. */
  partsWearPct: number;
  /** Можно ли эксперту корректировать физический износ (расчёт > 50%). */
  manualAllowed: boolean;
  laborMarkupPct: number;
}

export function computeValuation(input: ValuationInput): Valuation {
  const ageYears = ageInYears(input.carYear, input.valuationDate);
  const valuationYear = (input.valuationDate ?? new Date()).getFullYear();
  const avgAnnualMileageK = averageAnnualMileageK({
    bodyKind: bodyKindOf(input.bodyType),
    lengthM: input.lengthM,
    ageYears,
    isLocal: input.isLocal,
    usage: input.usage,
  });
  const mileageByMethodKm = Math.round(avgAnnualMileageK * 1000 * ageYears);

  const requiredAnalogs = minAnalogs(input.productionStopped, input.isLocal);
  const market = marketValue(
    input.analogPrices,
    input.bargainPct,
    requiredAnalogs,
  );

  const physical = input.carClass
    ? physicalWear({
        carClass: input.carClass,
        ageYears,
        mileageKm: input.odometerFaulty ? null : input.mileageKm,
        avgAnnualMileageK,
        region: input.region,
      })
    : null;
  const manualAllowed =
    physical !== null && physical.pct > MANUAL_WEAR_THRESHOLD_PCT;
  const physicalPct =
    physical === null
      ? null
      : manualAllowed && input.manualPhysicalWearPct !== null
        ? round2(
            clamp(
              input.manualPhysicalWearPct,
              MIN_MANUAL_WEAR_PCT,
              MAX_PHYSICAL_WEAR_PCT,
            ),
          )
        : physical.pct;

  const functional = functionalWear({
    productionStopped: input.productionStopped,
    stopYear: input.productionStopYear,
    valuationYear,
    partsDiscontinued: input.partsDiscontinued,
    priorAccidents: input.priorAccidents,
    manyOwners: input.manyOwners,
  });
  const economicPct = clamp(
    Number(input.economicWearPct) || 0,
    0,
    MAX_ECONOMIC_WEAR_PCT,
  );

  let wearMethod: Valuation['wearMethod'] = null;
  let vehicleWearPct: number | null = null;
  if (!input.productionStopped) {
    if (input.newPrice && market.marketPrice !== null) {
      wearMethod = 'price';
      vehicleWearPct = priceWearPct(input.newPrice, market.marketPrice);
    }
  } else if (physicalPct !== null) {
    wearMethod = 'combined';
    vehicleWearPct = combinedWearPct(physicalPct, functional.pct, economicPct);
  }

  const partsWearPct =
    vehicleWearPct === null || vehicleWearPct <= NEW_CAR_WEAR_PCT
      ? 0
      : Math.min(vehicleWearPct, MAX_PARTS_WEAR_PCT);

  return {
    ageYears,
    avgAnnualMileageK,
    mileageByMethodKm,
    market,
    requiredAnalogs,
    physical,
    physicalPct,
    functional,
    economicPct,
    wearMethod,
    vehicleWearPct,
    partsWearPct,
    manualAllowed,
    laborMarkupPct: laborMarkupPct(ageYears),
  };
}
