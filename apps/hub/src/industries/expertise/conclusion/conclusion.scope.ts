import { formatDecimal, formatMoney, formatUzDate, numberToWordsUz } from '../../../core/lib/words.js';
import {
  CONDITION_SCALE,
  MAX_PARTS_WEAR_PCT,
  MAX_PHYSICAL_WEAR_PCT,
  NEW_CAR_WEAR_PCT,
  NORM_COLUMN_LABELS,
  ODOMETER_FAULTY,
  normColumnFor,
  workAmount,
  type CaseDetails,
  type ConditionKey,
  type ReportTotals,
} from '../valuation/index.js';

/**
 * Данные для бланка заключения: дело + данные заключения + итоги → метки шаблона (`{car_model}`, `{#damages}…`).
 * Тексты узбекские — как в заключениях AvtoExpert. Чистый код без базы: на нём же строится образец для проверки шаблона.
 */

/** Дело: то, что хранится в самой записи (не в данных заключения) */
export interface ConclusionCase {
  number: string;
  receivedOn: string;
  /** Дата заключения; null — день приёма */
  reportedOn: string | null;
  carModel: string;
  carYear: number | null;
  plate: string;
  vin: string;
  mileage: number | null;
  ownerName: string;
  expertName: string;
}

export const PHOTO_SLOTS = 6;
/** Место под фото в бланке: 8,2 × 6,2 см (313 × 235 px при 96 dpi) */
export const PHOTO_BOX = [313, 235] as const;

type Row = Record<string, unknown>;

const TRANSMISSION_UZ: Record<string, string> = { МКПП: 'МУЎҚ/УЎҚ', АКПП: 'АУЎҚ/УЎҚ' };
const PRODUCTION_STATUS_UZ: Record<string, string> = { 'В производстве': 'ишлаб чиқарилмоқда', 'Снят с производства': 'ишлаб чиқариш тўхтатилган' };
const CONDITION_LABEL_UZ: Record<ConditionKey, string> = {
  new: 'янги',
  very_good: 'жуда яхши',
  good: 'яхши',
  satisfactory: 'қониқарли',
  conditional: 'шартли-яроқли',
  poor: 'қониқарсиз',
  limited: 'чекланган ҳолат',
};
/** СТО по умолчанию, если эксперт не указал источники нормо-часа */
const DEFAULT_HOURLY_SOURCE = 'Samavtotexxizmat';

const pct = (n: number | null | undefined) => (n === null || n === undefined ? '' : formatDecimal(n));

/** Строки акта осмотра: «вид повреждения (уточнение)» */
function damagesRows(d: CaseDetails): Row[] {
  return d.damages.map((x, i) => ({ idx: i + 1, part: x.part, damage: x.note?.trim() ? `${x.damage} (${x.note.trim()})` : x.damage }));
}

/** Таблицы работ «Ечиб – ўрнатиш» (снятие) и «Таъмирлаш ишлари» (ремонт и геометрия): № | Номи | Н/с | Сони | Нархи | Сўммаси */
function worksRows(d: CaseDetails, kinds: readonly string[]): Row[] {
  return d.works
    .filter((w) => kinds.includes(w.kind))
    .map((w, i) => {
      const qty = Number(w.qty) || 1;
      const sum = Number(w.price) || 0;
      const unit = w.hours === null ? Math.round(sum / qty) : workAmount(w.hours, 1, d.hourlyRate);
      return { idx: i + 1, part_name: w.name, hours: w.hours === null ? '' : formatDecimal(w.hours), qty: formatDecimal(qty), price: formatMoney(unit), sum: formatMoney(sum) };
    });
}

/** «Бўёқлаш ишлари»: окраска и полировка — по одной строке с суммой нормо-часов и перечнем элементов */
function paintScope(d: CaseDetails): Row {
  const rate = d.hourlyRate ?? 0;
  const part = (hoursKey: 'paintHours' | 'polishHours', priceKey: 'paintPrice' | 'polishPrice') => {
    const rows = d.paint.filter((w) => w[priceKey] > 0 || (w[hoursKey] ?? 0) > 0);
    const hours = rows.reduce((acc, w) => acc + (w[hoursKey] !== null ? Number(w[hoursKey]) : rate > 0 ? w[priceKey] / rate : 0), 0);
    const sum = rows.reduce((acc, w) => acc + (w[priceKey] || 0), 0);
    return { has: rows.length > 0, parts: rows.map((w) => w.name).filter(Boolean).join(', '), hours: formatDecimal(hours), sum: formatMoney(sum) };
  };
  const paint = part('paintHours', 'paintPrice');
  const polish = part('polishHours', 'polishPrice');
  return {
    has_paint: paint.has,
    paint_parts: paint.parts,
    paint_hours: paint.hours,
    paint_sum: paint.sum,
    has_polish: polish.has,
    polish_idx: paint.has ? 2 : 1,
    polish_parts: polish.parts,
    polish_hours: polish.hours,
    polish_sum: polish.sum,
  };
}

/** Запчасти: № | Номи | Сони | Нархи | Сўммаси */
const partsRows = (d: CaseDetails): Row[] => d.parts.map((p, i) => ({ idx: i + 1, name: p.name, qty: p.qty, price: formatMoney(p.price), sum: formatMoney(Math.round(p.qty * p.price)) }));

/** Материалы: количество с единицей («0,6 кг») */
const materialsRows = (d: CaseDetails): Row[] =>
  d.materials.map((m, i) => {
    const qty = String(Math.round(Number(m.qty) * 1000) / 1000).replace('.', ',');
    return { idx: i + 1, name: m.name, qty: m.unit ? `${qty} ${m.unit}` : qty, price: formatMoney(m.price), sum: formatMoney(Math.round(m.qty * m.price)) };
  });

/** Чьи нормы времени применены (для списка литературы) */
function normsModel(d: CaseDetails, carModel: string): string {
  if (d.normColumn) return NORM_COLUMN_LABELS[d.normColumn];
  const choice = normColumnFor(carModel, d.carClass);
  if (!choice) return '';
  return choice.byAnalog ? `${choice.label} (аналог по классу)` : choice.label;
}

/** Строки таблицы идентификации и литература из необязательных полей */
function detailsScope(d: CaseDetails): Row {
  const join = (parts: Array<string | null | undefined | false>) => parts.filter((p): p is string => Boolean(p)).join(', ');
  const modification = join([d.modification, d.equipment]);
  const seatsDoors = join([d.seats ? `ўриндиқлар – ${d.seats}` : null, d.doors ? `эшиклар – ${d.doors}` : null]);
  const engine = join([d.engineVolume ? `ҳажми ${formatMoney(d.engineVolume)} см³` : null, d.enginePower ? `қуввати ${d.enginePower} о.к.` : null, d.engineCylinders ? `${d.engineCylinders} цилиндр` : null]);
  const sourceText = (i: number) => (d.analogs[i]?.source?.trim() ? `; манба: ${d.analogs[i].source.trim()}` : '');
  const workshops = d.hourlySources.filter((w) => w.name.trim());
  return {
    has_manufacturer: Boolean(d.manufacturer),
    manufacturer: d.manufacturer,
    has_modification: Boolean(modification),
    modification_text: modification,
    has_seats_doors: Boolean(seatsDoors),
    seats_doors_text: seatsDoors,
    has_engine_specs: Boolean(engine),
    engine_specs: engine,
    has_paint_type: Boolean(d.paintType),
    paint_type: d.paintType,
    analog1_source_text: sourceText(0),
    analog2_source_text: sourceText(1),
    analog3_source_text: sourceText(2),
    hourly_sources: (workshops.length ? workshops : [{ name: DEFAULT_HOURLY_SOURCE, rate: null }]).map((w) => ({ name: w.name.trim(), rate_text: w.rate ? ` (${formatMoney(w.rate)} сўм)` : '' })),
  };
}

/** Износ по MBS-15, рыночная стоимость, надбавка к работам */
function valuationScope(c: ConclusionCase, d: CaseDetails, t: ReportTotals): Row {
  const v = t.valuation;
  const faulty = d.odometerStatus === ODOMETER_FAULTY;
  const phys = v.physical;
  const manual = phys !== null && v.physicalPct !== phys.pct;
  const condition = d.wearCondition && d.wearCondition in CONDITION_SCALE ? d.wearCondition : null;
  let physicalNote = '';
  if (manual) {
    physicalNote = `; ҳисобланган жисмоний емирилиш 50% дан ортиқ бўлганлиги сабабли методиканинг 68-банди ва 10-иловасига асосан транспорт воситасининг техник ҳолати${
      condition ? ` («${CONDITION_LABEL_UZ[condition]}»)` : ''
    } инобатга олиниб, жисмоний емирилиш ${pct(v.physicalPct)}% деб қабул қилинди`;
  } else if (phys?.capped) {
    physicalNote = `; 70-бандга асосан жисмоний емирилиш ${MAX_PHYSICAL_WEAR_PCT}% деб қабул қилинди`;
  }
  let partsNote = '';
  if (v.vehicleWearPct !== null && v.vehicleWearPct > MAX_PARTS_WEAR_PCT) {
    partsNote = ` (15-сон МБС методикасининг 86-бандига асосан ${MAX_PARTS_WEAR_PCT}% дан ортиқ емирилиш ${MAX_PARTS_WEAR_PCT}% деб қабул қилинади)`;
  } else if (v.vehicleWearPct !== null && v.vehicleWearPct <= NEW_CAR_WEAR_PCT) {
    partsNote = ` (70-бандга асосан ${NEW_CAR_WEAR_PCT}% дан ошмаган емирилишда эҳтиёт қисмларнинг емирилиши қўлланилмайди)`;
  }
  const shown = (i: number) => v.market.marketPrice !== null && (d.analogs[i]?.price ?? 0) > 0;
  const analog = (i: number) => ({ [`analog${i + 1}_mileage`]: formatMoney(d.analogs[i]?.mileage), [`analog${i + 1}_price`]: formatMoney(d.analogs[i]?.price) });
  return {
    mileage_text: faulty ? '-' : `${formatMoney(c.mileage)} км`,
    odometer_faulty: faulty,
    avg_annual_mileage: pct(v.avgAnnualMileageK),
    mileage_by_method: formatMoney(v.mileageByMethodKm),
    has_analog1: shown(0),
    has_analog2: shown(1),
    has_analog3: shown(2),
    ...analog(0),
    ...analog(1),
    ...analog(2),
    has_market: v.market.marketPrice !== null,
    bargain_pct: pct(d.bargainPct),
    average_price: formatMoney(t.averagePrice),
    market_price: formatMoney(t.marketPrice),
    factory_price: formatMoney(d.factoryPrice),
    has_wear: v.vehicleWearPct !== null,
    vehicle_wear_pct: pct(v.vehicleWearPct),
    wear_by_price: v.wearMethod === 'price',
    wear_combined: v.wearMethod === 'combined',
    car_class: d.carClass ?? '',
    annual_wear_pct: pct(phys?.annualPct),
    base_wear_pct: pct(phys?.basePct),
    mileage_wear_pct: pct(phys?.mileagePct),
    region_coef: phys ? phys.regionCoef.toFixed(3).replace('.', ',') : '',
    physical_wear_calc_pct: pct(phys?.pct),
    physical_wear_pct: pct(v.physicalPct),
    physical_wear_note: physicalNote,
    functional_wear_pct: pct(v.functional.pct),
    years_since_stop: v.functional.yearsSinceStop,
    m1_pct: pct(v.functional.m1),
    m2_pct: pct(v.functional.m2),
    m3_pct: pct(v.functional.m3),
    m4_pct: pct(v.functional.m4),
    economic_wear_pct: pct(v.economicPct),
    parts_wear_pct: pct(v.partsWearPct),
    parts_wear_note: partsNote,
    has_markup: t.laborMarkupPct > 0,
    labor_markup_pct: t.laborMarkupPct,
    labor_markup_sum: formatMoney(t.laborMarkupSum),
    works_subtotal: formatMoney(t.worksSubtotal),
    works_total_label: t.laborMarkupPct > 0 ? 'Жами устама ва ҚҚС билан' : 'Жами ҚҚС билан',
  };
}

/** Раздел УТС (MBS-15 п. 88–100) и слагаемое УТС в синтезе */
function tqyScope(t: ReportTotals): Row {
  const tqy = t.tqy;
  const shown = Boolean(tqy?.applicable && tqy.lines.length > 0);
  return {
    has_tqy: shown,
    tqy_lines: shown ? (tqy?.lines ?? []).map((l, i) => ({ idx: i + 1, label: l.label, pct: formatDecimal(l.pct) })) : [],
    tqy_pct: formatDecimal(tqy?.totalPct ?? 0),
    tqy_car_value: formatMoney(t.marketPrice),
    tqy_amount: formatMoney(t.tqyAmount),
    tqy_term: shown ? ` + ${formatMoney(t.tqyAmount)}` : '',
    tqy_not_applicable: Boolean(tqy && !tqy.applicable),
    tqy_reason: tqy?.reason ?? '',
  };
}

/** Фото повреждений: подписи и (если есть) картинки по местам 1…6 */
export interface ConclusionPhoto {
  caption: string;
  /** Байты изображения; null — файл недоступен (место остаётся пустым, подпись печатается) */
  bytes: Buffer | null;
}

/** Все метки бланка. Ключи совпадают с метками шаблона (см. список полей в настройках) */
export function buildScope(c: ConclusionCase, d: CaseDetails, t: ReportTotals, photos: ConclusionPhoto[]): Row {
  const reportDate = c.reportedOn ?? d.valuationOn ?? c.receivedOn;
  const slots: Row = {};
  for (let i = 1; i <= PHOTO_SLOTS; i++) {
    slots[`photo_${i}`] = photos[i - 1]?.bytes ?? '';
    slots[`caption_${i}`] = photos[i - 1]?.caption ?? '';
  }
  return {
    expert_name: c.expertName,
    report_number: c.number,
    report_date: formatUzDate(reportDate),
    application_date: formatUzDate(c.receivedOn),
    report_year: Number(reportDate.slice(0, 4)),
    car_model: c.carModel,
    car_year: c.carYear ?? '',
    car_color: d.carColor,
    body_type: d.bodyType,
    license_plate: c.plate,
    owner_name: c.ownerName,
    tech_passport: d.techPassport,
    tech_passport_place: d.techPassportPlace,
    mileage: formatMoney(c.mileage),
    odometer_status: d.odometerStatus,
    years_in_use: t.valuation.ageYears,
    vin_code: c.vin,
    engine_number: d.engineNumber,
    transmission_type: TRANSMISSION_UZ[d.transmissionType] ?? d.transmissionType,
    camera_model: d.cameraModel,
    production_status: PRODUCTION_STATUS_UZ[d.productionStatus] ?? d.productionStatus,
    hourly_rate: formatMoney(d.hourlyRate),
    damages: damagesRows(d),
    removal_works: worksRows(d, ['removal']),
    repair_works: worksRows(d, ['repair', 'geometry']),
    ...paintScope(d),
    spare_parts: partsRows(d),
    materials: materialsRows(d),
    repair_total: formatMoney(t.repairTotal),
    paint_total: formatMoney(t.paintTotal),
    works_total: formatMoney(t.worksTotal),
    spare_parts_total: formatMoney(t.sparePartsTotal),
    spare_parts_with_wear: formatMoney(t.sparePartsWithWear),
    materials_total: formatMoney(t.materialsTotal),
    grand_total: formatMoney(t.grandTotal),
    grand_total_words: numberToWordsUz(Math.round(t.grandTotal)),
    norms_model: normsModel(d, c.carModel),
    ...valuationScope(c, d, t),
    ...detailsScope(d),
    ...tqyScope(t),
    ...slots,
  };
}
