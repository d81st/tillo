import { readFileSync } from 'node:fs';
import Docxtemplater from 'docxtemplater';
import ImageModule from 'docxtemplater-image-module-free';
import { imageSize } from 'image-size';
import PizZip from 'pizzip';
import { logger } from '../../shared/logger/logger.js';
import { fileStore } from '../../shared/services/fileStore.js';
import { documentCache } from './reports.cache.js';
import {
  formatDecimal,
  formatMoney,
  formatUzDate,
  numberToWordsUz,
} from './reports.format.js';
import {
  computeSlotImageSizePx,
  emptyPhotoSlotScope,
  PHOTO_SLOT_COUNT,
  type PhotoSlotScope,
  parseSlotIndexFromTag,
} from './reports.photo.slots.js';
import { reportRepository } from './reports.repository.js';
import { precheckTables } from './reports.tables.js';
import { ODOMETER_FAULTY, type ReportTotals } from './reports.totals.js';
import {
  type ConditionKey,
  MAX_PARTS_WEAR_PCT,
  MAX_PHYSICAL_WEAR_PCT,
  NEW_CAR_WEAR_PCT,
} from './reports.valuation.js';
import { type WorkKind, workAmount } from './reports.works.js';

/**
 * Image module for the six `{%photo_N}` slots. Each slot value is an absolute
 * file path or `''` (empty slot, rendered as nothing). Images are fitted into the
 * slot geometry from `reports.photo.slots.ts` without upscaling.
 */
export function createPhotoImageModule(): ImageModule {
  return new ImageModule({
    centered: false,
    fileType: 'docx',
    getImage(tagValue: string, _tagName: string): Buffer | null {
      if (!tagValue) return null;
      return readFileSync(tagValue);
    },
    getSize(
      img: Buffer | Uint8Array,
      _tagValue: string,
      tagName: string,
    ): [number, number] {
      const { width, height } = imageSize(img);
      const slotIndex = parseSlotIndexFromTag(tagName) ?? 1;
      return computeSlotImageSizePx(width ?? 0, height ?? 0, slotIndex);
    },
  });
}

// --- Repeating-row collections ---

type Row = Record<string, unknown>;

/** Template column → source column, per repeating group. */
const COLLECTION_FIELDS = {
  spare_parts: { name: 'name', qty: 'qty', price: 'price' },
  materials: { name: 'name', qty: 'qty', unit: 'unit', price: 'price' },
} as const;

export type CollectionName = keyof typeof COLLECTION_FIELDS;

/** Все повторяющиеся группы шаблона (для `precheckTables`). */
const TABLE_GROUPS = [
  'damages',
  'removal_works',
  'repair_works',
  'spare_parts',
  'materials',
  'tqy_lines',
] as const;

const MONEY_COLUMNS = new Set(['price', 'sum']);

/**
 * Maps DB rows of a repeating group to template rows: renames columns, fills
 * `''`/`0` defaults, adds a 1-based `idx` and, for qty×price groups, a `sum`.
 * Money columns are formatted with thousands separators.
 */
export function mapCollection(name: CollectionName, items: Row[]): Row[] {
  const fields = COLLECTION_FIELDS[name] as Record<string, string>;
  return items.map((item, i) => {
    const row: Row = { idx: i + 1 };
    for (const [to, from] of Object.entries(fields)) {
      const value = item[from];
      row[to] = value ?? (MONEY_COLUMNS.has(to) || to === 'qty' ? 0 : '');
    }
    row.sum = Math.round(Number(row.qty) * Number(row.price));
    // Материалы: «0,6 кг».
    if ('unit' in row) {
      const qty = String(Math.round(Number(row.qty) * 1000) / 1000).replace(
        '.',
        ',',
      );
      row.qty = row.unit ? `${qty} ${row.unit}` : qty;
      delete row.unit;
    }
    for (const key of Object.keys(row)) {
      if (MONEY_COLUMNS.has(key)) row[key] = formatMoney(row[key] as number);
    }
    return row;
  });
}

/** Таблицы работ: «Ечиб – ўрнатиш» и «Таъмирлаш ишлари». */
const WORK_TABLE_KINDS = {
  removal_works: ['removal'],
  repair_works: ['repair', 'geometry'],
} as const satisfies Record<string, readonly WorkKind[]>;

/**
 * Строки таблицы работ «№ | Номи | Н/с | Сони | Нархи | Сўммаси».
 * `Нархи` — стоимость одной работы (нормо-часы × нормо-час), `Сўммаси` —
 * сохранённая сумма строки (её считает сервер). У старых строк без часов
 * колонка «Н/с» пустая.
 */
export function mapWorks(
  table: keyof typeof WORK_TABLE_KINDS,
  items: Row[],
  hourlyRate: number,
): Row[] {
  const kinds: readonly string[] = WORK_TABLE_KINDS[table];
  return items
    .filter((w) => kinds.includes(String(w.kind ?? 'repair')))
    .map((w, i) => {
      const qty = Number(w.qty ?? 1) || 1;
      const sum = Number(w.price) || 0;
      const hours =
        w.hours === null || w.hours === undefined ? null : Number(w.hours);
      const unit =
        hours === null
          ? Math.round(sum / qty)
          : workAmount(hours, 1, hourlyRate);
      return {
        idx: i + 1,
        part_name: String(w.partName ?? ''),
        hours: hours === null ? '' : formatDecimal(hours),
        qty: formatDecimal(qty),
        price: formatMoney(unit),
        sum: formatMoney(sum),
      };
    });
}

/**
 * Раздел «Бўёқлаш ишлари»: окраска и полировка — по одной строке с суммой
 * нормо-часов всех элементов и их перечнем.
 */
export function paintScope(items: Row[], hourlyRate: number): Row {
  const part = (hoursKey: string, priceKey: string) => {
    const rows = items.filter(
      (w) => Number(w[priceKey]) > 0 || Number(w[hoursKey]) > 0,
    );
    const hours = rows.reduce((acc, w) => {
      const h = w[hoursKey];
      if (h !== null && h !== undefined) return acc + Number(h);
      return acc + (hourlyRate > 0 ? Number(w[priceKey]) / hourlyRate : 0);
    }, 0);
    const sum = rows.reduce((acc, w) => acc + (Number(w[priceKey]) || 0), 0);
    return {
      has: rows.length > 0,
      parts: rows
        .map((w) => String(w.partName ?? ''))
        .filter(Boolean)
        .join(', '),
      hours: formatDecimal(hours),
      sum: formatMoney(sum),
    };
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

// --- Photo slots ---

/**
 * Builds the `photo_N`/`caption_N` scope from the report's photos ordered by
 * position. Positions outside 1..6 are ignored; the first row wins on a
 * duplicate position; a missing or unreadable file leaves its slot empty but
 * keeps the caption. Paths are resolved via `basename` so they cannot leave
 * PHOTOS_DIR.
 */
export async function buildPhotoScope(
  reportId: string,
): Promise<PhotoSlotScope> {
  const rows =
    await reportRepository.listPhotosByReportIdOrderedByPosition(reportId);

  const scope = emptyPhotoSlotScope();
  const seenPositions = new Set<number>();
  const duplicateGroups = new Map<number, string[]>();

  for (const row of rows) {
    const pos = row.position;
    if (!Number.isInteger(pos) || pos < 1 || pos > PHOTO_SLOT_COUNT) continue;

    if (seenPositions.has(pos)) {
      duplicateGroups.set(pos, [...(duplicateGroups.get(pos) ?? []), row.id]);
      continue;
    }
    seenPositions.add(pos);

    scope[`caption_${pos}` as keyof PhotoSlotScope] = row.caption ?? '';

    if (!row.filePath) {
      logger.error('photo_missing_at_render', {
        photoId: row.id,
        file_path: row.filePath,
        reason: 'no_file_path',
      });
      continue;
    }

    const absPath = await fileStore.resolvePhotoPath(row.filePath);
    if (!absPath) {
      logger.error('photo_missing_at_render', {
        photoId: row.id,
        file_path: row.filePath,
        reason: 'file_unavailable',
      });
      continue;
    }

    scope[`photo_${pos}` as keyof PhotoSlotScope] = absPath;
  }

  for (const [position, dupIds] of duplicateGroups) {
    const winnerId = rows.find((r) => r.position === position)?.id;
    logger.warn('duplicate_photo_position', {
      reportId,
      position,
      photoIds: winnerId ? [winnerId, ...dupIds] : dupIds,
    });
  }

  return scope;
}

// --- Render input ---

export type { ReportTotals } from './reports.totals.js';

export interface ReportData {
  expertName: string;
  reportNumber: string;
  reportDate: Date | null;
  applicationDate: Date | null;
  carModel: string;
  carYear: number;
  carColor: string;
  bodyType: string;
  licensePlate: string;
  ownerName: string;
  techPassport: string;
  techPassportPlace: string;
  mileage: number;
  odometerStatus: string;
  vinCode: string;
  engineNumber: string;
  transmissionType: string;
  cameraModel: string;
  productionStatus: string;
  analog1Mileage: number;
  analog1Price: number;
  analog2Mileage: number;
  analog2Price: number;
  analog3Mileage: number;
  analog3Price: number;
  factoryPrice: number;
  /** Коэффициент торга, % (90–95). */
  bargainPct: number | null;
  carClass: string;
  /** Шкала технического состояния при ручной корректировке износа. */
  wearCondition: string | null;
  hourlyRate: number;
  /** Необязательные данные о машине (MBS-15, п. 605.15). */
  details?: VehicleDetails;
  /** Источники цен аналогов 1–3 (сайт, ссылка). */
  analogSources?: [string, string, string];
  /** СТО, по которым определён нормо-час. */
  hourlySources?: { name: string; rate?: number | null }[];
  /** Чьи нормы времени применены: «Ласетти» или «Ласетти (аналог по классу)». */
  normsModel?: string;
  /** Акт осмотра: повреждённые части (узбекский текст). */
  damages?: Damage[];
  repairWorks: Row[];
  paintWorks: Row[];
  spareParts: Row[];
  materials: Row[];
  totals: ReportTotals;
  /** Photo slots; omitted → all six render empty. */
  photoSlots?: PhotoSlotScope;
}

/** Повреждение при осмотре (`reports.damages`). */
export interface Damage {
  part: string;
  damage: string;
  note?: string;
}

/** Строки таблицы повреждений: «вид повреждения (уточнение)». */
export function mapDamages(damages: Damage[] | undefined): Row[] {
  return (damages ?? []).map((d, i) => ({
    idx: i + 1,
    part: d.part,
    damage: d.note?.trim() ? `${d.damage} (${d.note.trim()})` : d.damage,
  }));
}

/** Коробка передач в заключении, как в образцах эксперта (узбекский). */
const TRANSMISSION_UZ: Record<string, string> = {
  МКПП: 'МУЎҚ/УЎҚ',
  АКПП: 'АУЎҚ/УЎҚ',
};

export interface VehicleDetails {
  manufacturer?: string | null;
  modification?: string | null;
  equipment?: string | null;
  seats?: number | null;
  doors?: number | null;
  engineVolume?: number | null;
  enginePower?: number | null;
  engineCylinders?: number | null;
  paintType?: string | null;
}

/** СТО по умолчанию, если эксперт не указал источники нормо-часа. */
const DEFAULT_HOURLY_SOURCE = 'Samavtotexxizmat';

/** Строки таблицы идентификации и литература из необязательных полей. */
export function detailsScope(data: ReportData): Record<string, unknown> {
  const d = data.details ?? {};
  const join = (parts: (string | null | undefined | false)[]) =>
    parts.filter((p): p is string => Boolean(p)).join(', ');
  const modification = join([d.modification, d.equipment]);
  const seatsDoors = join([
    d.seats ? `ўриндиқлар – ${d.seats}` : null,
    d.doors ? `эшиклар – ${d.doors}` : null,
  ]);
  const engine = join([
    d.engineVolume ? `ҳажми ${formatMoney(d.engineVolume)} см³` : null,
    d.enginePower ? `қуввати ${d.enginePower} о.к.` : null,
    d.engineCylinders ? `${d.engineCylinders} цилиндр` : null,
  ]);
  const sources = data.analogSources ?? ['', '', ''];
  const sourceText = (s: string) => (s.trim() ? `; манба: ${s.trim()}` : '');
  const workshops = (data.hourlySources ?? []).filter((w) => w.name.trim());
  return {
    has_manufacturer: Boolean(d.manufacturer),
    manufacturer: d.manufacturer ?? '',
    has_modification: Boolean(modification),
    modification_text: modification,
    has_seats_doors: Boolean(seatsDoors),
    seats_doors_text: seatsDoors,
    has_engine_specs: Boolean(engine),
    engine_specs: engine,
    has_paint_type: Boolean(d.paintType),
    paint_type: d.paintType ?? '',
    analog1_source_text: sourceText(sources[0]),
    analog2_source_text: sourceText(sources[1]),
    analog3_source_text: sourceText(sources[2]),
    hourly_sources: (workshops.length
      ? workshops
      : [{ name: DEFAULT_HOURLY_SOURCE, rate: null }]
    ).map((w) => ({
      name: w.name.trim(),
      rate_text: w.rate ? ` (${formatMoney(w.rate)} сўм)` : '',
    })),
  };
}

/** Статус производства в заключении (узбекский). */
const PRODUCTION_STATUS_UZ: Record<string, string> = {
  'В производстве': 'ишлаб чиқарилмоқда',
  'Снят с производства': 'ишлаб чиқариш тўхтатилган',
};

/** Процент и дробь для текста заключения: до 2 знаков, запятая (`27,77`). */
const pct = (n: number | null | undefined) =>
  n === null || n === undefined ? '' : formatDecimal(n);

/** Расшифровка шкалы технического состояния (прил. 10) для текста. */
const CONDITION_LABEL_UZ: Record<ConditionKey, string> = {
  new: 'янги',
  very_good: 'жуда яхши',
  good: 'яхши',
  satisfactory: 'қониқарли',
  conditional: 'шартли-яроқли',
  poor: 'қониқарсиз',
  limited: 'чекланган ҳолат',
};

/** Поля, связанные с оценкой по MBS-15 (износ, рынок, надбавка). */
function valuationScope(data: ReportData): Record<string, unknown> {
  const t = data.totals;
  const v = t.valuation;
  const money = formatMoney;
  const faulty = data.odometerStatus === ODOMETER_FAULTY;
  const phys = v.physical;
  const manual = phys !== null && v.physicalPct !== phys.pct;
  const condition = data.wearCondition as ConditionKey | null;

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
  } else if (
    v.vehicleWearPct !== null &&
    v.vehicleWearPct <= NEW_CAR_WEAR_PCT
  ) {
    partsNote = ` (70-бандга асосан ${NEW_CAR_WEAR_PCT}% дан ошмаган емирилишда эҳтиёт қисмларнинг емирилиши қўлланилмайди)`;
  }

  const analogShown = (price: number) =>
    v.market.marketPrice !== null && price > 0;

  return {
    mileage_text: faulty ? '-' : `${money(data.mileage)} км`,
    odometer_faulty: faulty,
    avg_annual_mileage: pct(v.avgAnnualMileageK),
    mileage_by_method: money(v.mileageByMethodKm),
    has_analog1: analogShown(data.analog1Price),
    has_analog2: analogShown(data.analog2Price),
    has_analog3: analogShown(data.analog3Price),
    has_market: v.market.marketPrice !== null,
    bargain_pct: pct(data.bargainPct),
    average_price: money(t.averagePrice),
    market_price: money(t.marketPrice),
    factory_price: money(data.factoryPrice),
    has_wear: v.vehicleWearPct !== null,
    vehicle_wear_pct: pct(v.vehicleWearPct),
    wear_by_price: v.wearMethod === 'price',
    wear_combined: v.wearMethod === 'combined',
    car_class: data.carClass,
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
    labor_markup_sum: money(t.laborMarkupSum),
    works_subtotal: money(t.worksSubtotal),
    works_total_label:
      t.laborMarkupPct > 0 ? 'Жами устама ва ҚҚС билан' : 'Жами ҚҚС билан',
  };
}

/** Раздел УТС (MBS-15 п. 88–100) и слагаемое УТС в синтезе. */
export function tqyScope(t: ReportTotals): Record<string, unknown> {
  const tqy = t.tqy;
  const shown = Boolean(tqy?.applicable && tqy.lines.length > 0);
  return {
    has_tqy: shown,
    tqy_lines: shown
      ? (tqy?.lines ?? []).map((l, i) => ({
          idx: i + 1,
          label: l.label,
          pct: formatDecimal(l.pct),
        }))
      : [],
    tqy_pct: formatDecimal(tqy?.totalPct ?? 0),
    tqy_car_value: formatMoney(t.marketPrice),
    tqy_amount: formatMoney(t.tqyAmount),
    tqy_term: shown ? ` + ${formatMoney(t.tqyAmount)}` : '',
    tqy_not_applicable: Boolean(tqy && !tqy.applicable),
    tqy_reason: tqy?.reason ?? '',
  };
}

/** Builds the flat scope consumed by the template (keys match the placeholders). */
export function buildRenderData(data: ReportData): Record<string, unknown> {
  const t = data.totals;
  const reportYear = data.reportDate?.getFullYear() ?? new Date().getFullYear();
  const money = formatMoney;

  return {
    expert_name: data.expertName,
    report_number: data.reportNumber,
    report_date: formatUzDate(data.reportDate),
    application_date: formatUzDate(data.applicationDate),
    report_year: reportYear,
    car_model: data.carModel,
    car_year: data.carYear,
    car_color: data.carColor,
    body_type: data.bodyType,
    license_plate: data.licensePlate,
    owner_name: data.ownerName,
    tech_passport: data.techPassport,
    tech_passport_place: data.techPassportPlace,
    mileage: money(data.mileage),
    odometer_status: data.odometerStatus,
    years_in_use: t.valuation.ageYears,
    vin_code: data.vinCode,
    engine_number: data.engineNumber,
    transmission_type:
      TRANSMISSION_UZ[data.transmissionType] ?? data.transmissionType,
    camera_model: data.cameraModel,
    production_status:
      PRODUCTION_STATUS_UZ[data.productionStatus] ?? data.productionStatus,
    analog1_mileage: money(data.analog1Mileage),
    analog1_price: money(data.analog1Price),
    analog2_mileage: money(data.analog2Mileage),
    analog2_price: money(data.analog2Price),
    analog3_mileage: money(data.analog3Mileage),
    analog3_price: money(data.analog3Price),
    hourly_rate: money(data.hourlyRate),
    damages: mapDamages(data.damages),
    removal_works: mapWorks('removal_works', data.repairWorks, data.hourlyRate),
    repair_works: mapWorks('repair_works', data.repairWorks, data.hourlyRate),
    ...paintScope(data.paintWorks, data.hourlyRate),
    spare_parts: mapCollection('spare_parts', data.spareParts),
    materials: mapCollection('materials', data.materials),
    repair_total: money(t.repairTotal),
    paint_total: money(t.paintTotal),
    works_total: money(t.worksTotal),
    spare_parts_total: money(t.sparePartsTotal),
    spare_parts_with_wear: money(t.sparePartsWithWear),
    materials_total: money(t.materialsTotal),
    grand_total: money(t.grandTotal),
    grand_total_words: numberToWordsUz(Math.round(t.grandTotal)),
    norms_model: data.normsModel ?? '',
    ...valuationScope(data),
    ...detailsScope(data),
    ...tqyScope(t),
    ...(data.photoSlots ?? emptyPhotoSlotScope()),
  };
}

// --- Template ---

let templateCache: Buffer | null = null;

async function getTemplate(): Promise<Buffer> {
  if (!templateCache) {
    const buffer = await fileStore.readTemplate();
    if (buffer.length < 4 || buffer.readUInt32BE(0) !== 0x504b0304) {
      throw new Error('Template file is not a valid DOCX/ZIP');
    }
    templateCache = buffer;
  }
  return templateCache;
}

/** Шаблон больше этого не принимается (наш — около 50 КБ). */
export const TEMPLATE_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Проверка загружаемого шаблона: это настоящий .docx, и docxtemplater
 * разбирает его плейсхолдеры. Возвращает причину отказа или `null`.
 * Иначе испорченный файл сломал бы скачивание всех заключений.
 */
export function templateProblem(buffer: Buffer): string | null {
  if (buffer.length > TEMPLATE_MAX_BYTES) return 'Файл шаблона больше 5 МБ';
  if (buffer.length < 4 || buffer.readUInt32BE(0) !== 0x504b0304) {
    return 'Это не файл Word (.docx)';
  }
  try {
    const zip = new PizZip(buffer);
    if (!zip.file('word/document.xml')) return 'Это не файл Word (.docx)';
    new Docxtemplater(zip, {
      paragraphLoop: true,
      linebreaks: true,
      modules: [createPhotoImageModule()],
    });
  } catch {
    return 'Шаблон не читается: проверьте плейсхолдеры в фигурных скобках';
  }
  return null;
}

/** Drops the cached template; call after replacing the file. */
export function invalidateTemplateCache(): void {
  templateCache = null;
  // Документы, собранные по прежнему шаблону, больше не отдаются.
  documentCache.invalidateAll();
}

export class DocGenerator {
  async generateDocument(data: ReportData): Promise<Buffer> {
    try {
      const zip = new PizZip(await getTemplate());
      const doc = new Docxtemplater(zip, {
        paragraphLoop: true,
        linebreaks: true,
        modules: [createPhotoImageModule()],
        // Unresolved scalar placeholders render as empty text, never as literal tags.
        nullGetter: () => '',
      });

      const renderData = buildRenderData(data);
      precheckTables(renderData, TABLE_GROUPS);
      doc.render(renderData);

      return doc.getZip().generate({
        type: 'nodebuffer',
        compression: 'DEFLATE',
      }) as Buffer;
    } catch (error) {
      const originalMessage =
        error instanceof Error ? error.message : String(error);
      logger.error('Document generation error', { error, originalMessage });
      throw new Error(`Document generation error: ${originalMessage}`, {
        cause: error,
      });
    }
  }
}
