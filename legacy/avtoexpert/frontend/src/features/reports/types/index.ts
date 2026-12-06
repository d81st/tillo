import type { TqyData } from '../lib/tqy';
import type { CarClass, ConditionKey, RegionType, UsageType } from '../lib/valuation';
import type { PlateKind } from '../lib/vehicleIds';
import type { NormColumn, WorkKind } from '../lib/works';
export interface Expert {
  id: string;
  full_name: string;
}

export interface ExpertsQueryParams {
  search?: string;
}

/** Derived on the server: 'complete' when every required field is filled. */
export type ReportStatus = 'incomplete' | 'complete';

export interface Report {
  id: string;
  status: ReportStatus;
  current_step: number;
  car_model?: string;
  license_plate?: string;
  owner_name?: string;
  expert_id: string;
  report_number: string;
  report_date: string;
  application_date: string;
  created_at: string;
  updated_at: string;
  /** Документ скачан, а данные с тех пор менялись. */
  edited_after_issue: boolean;
  /** Когда последний раз скачали документ. */
  issued_at?: string;
  /** Когда последний раз менялись данные документа. */
  content_changed_at?: string;
}

export interface Step1Data {
  expert_id: string;
  report_number: string;
  report_date: string;
  application_date: string;
}

export interface Step2Data {
  car_model: string;
  car_year: number;
  car_color: string;
  body_type: string;
  license_plate: string;
  /** Вид госномера для проверки формата; на сервер не уходит. */
  plate_kind?: PlateKind;
  owner_name: string;
  tech_passport: string;
  tech_passport_place?: string;
  mileage?: number;
  odometer_status: 'Исправен' | 'Неисправен';
  vin_code: string;
  engine_number?: string;
  transmission_type: string;
  camera_model?: string;
  passport_match: boolean;
  /** Необязательные данные о машине (MBS-15, п. 605.15). */
  manufacturer?: string;
  modification?: string;
  equipment?: string;
  seats?: number;
  doors?: number;
  /** Объём двигателя, см³. */
  engine_volume?: number;
  /** Мощность двигателя, л.с. */
  engine_power?: number;
  engine_cylinders?: number;
  paint_type?: string;
}

export interface Step3Data {
  production_status: 'В производстве' | 'Снят с производства';
  analog1_mileage: number;
  analog1_price: number;
  analog2_mileage: number;
  analog2_price: number;
  analog3_mileage: number;
  analog3_price: number;
  /** Откуда взята цена аналога: сайт, ссылка (MBS-15, п. 605.12). */
  analog1_source?: string;
  analog2_source?: string;
  analog3_source?: string;
  factory_price?: number;
  /** Коэффициент торга, % (90–95). */
  bargain_pct: number;
  /** Год снятия модели с производства. */
  production_stop_year?: number;
  car_class?: CarClass;
  car_length_m?: number;
  is_local: boolean;
  usage_type: UsageType;
  region_type: RegionType;
  /** Функциональный износ: М2, М3, М4 (MBS-15, п. 65). */
  parts_discontinued: boolean;
  prior_accidents: boolean;
  many_owners: boolean;
  economic_wear_pct: number;
  /** Физический износ, скорректированный экспертом (п. 68). */
  manual_wear_pct?: number;
  wear_condition?: ConditionKey;
}

/** Работа по нормам: сумма = нормо-часы × количество × нормо-час. */
export interface RepairWork {
  part_name: string;
  kind: WorkKind;
  hours: number;
  qty: number;
  /** Пункт сборника норм, если работа взята оттуда. */
  norm_n?: number | null;
}

/** Окраска и полировка элемента, нормо-часы (0 — не выполняется). */
export interface PaintWork {
  part_name: string;
  paint_hours: number;
  polish_hours: number;
}

/** Повреждение при осмотре: узбекский текст для документа (из справочника или свой). */
export interface Damage {
  part: string;
  damage: string;
  /** Уточнение: «чап томони», «20×30 см». */
  note?: string;
}

export interface SparePart {
  name: string;
  qty: number;
  price: number;
}

export interface Material {
  name: string;
  /** Может быть дробным (0,6 кг). */
  qty: number;
  /** Единица измерения: кг, литр, дона, ком, алмаш. */
  unit?: string;
  price: number;
}

export interface HourlySource {
  name: string;
  /** Нормо-час этой СТО, сум; необязательно. */
  rate?: number;
}

export interface Step4Data {
  hourly_rate: number;
  /** Колонка сборника норм, выбранная вручную; `null` — по модели. */
  norm_column?: NormColumn | null;
  /** СТО, по которым определён нормо-час (MBS-15, п. 605.56). */
  hourly_sources?: HourlySource[];
  /** Отметки УТС (MBS-15 п. 88–100); `null` — УТС не начисляется. */
  tqy?: TqyData | null;
  /** Акт осмотра: что повреждено. */
  damages: Damage[];
  repair_works: RepairWork[];
  paint_works: PaintWork[];
  spare_parts: SparePart[];
  materials: Material[];
}

export interface ReportPhoto {
  id: string;
  url: string;
  file_path?: string;
  /**
   * Immutable server-assigned upload ordinal within a report; a deterministic
   * fallback ordering when `position` is absent.
   */
  sequence_number?: number;
  /**
   * User-provided caption text. Length is bounded by the server at
   * 200 Unicode code points after NFC normalisation; `null` (or missing)
   * indicates no caption has been set yet.
   */
  caption?: string | null;
  /**
   * 1-based display position within a report. Allocated at upload time
   * to the next free slot in `[1, 20]` and mutated by `PATCH … { position }`.
   * Primary ordering key when present.
   */
  position?: number;
}

export interface Step5Data {
  photos: ReportPhoto[];
}

export interface FinalizeResponse {
  status: string;
  download_url: string;
  filename?: string;
  grand_total: number;
}

/** Итоги заключения от сервера (те же формулы, что в документе). */
export interface ReportTotalsSummary {
  averagePrice: number;
  marketPrice: number;
  ageYears: number;
  vehicleWearPct: number | null;
  partsWearPct: number;
  laborMarkupPct: number;
  laborMarkupSum: number;
  repairTotal: number;
  paintTotal: number;
  worksTotal: number;
  sparePartsTotal: number;
  sparePartsWithWear: number;
  materialsTotal: number;
  tqyPct: number | null;
  tqyAmount: number;
  grandTotal: number;
}

/** Сводка `GET /api/reports/:id/summary`: что осталось заполнить и итоги. */
export interface ReportSummary {
  status: ReportStatus;
  missing: string[];
  totals: ReportTotalsSummary;
  issuedAt?: string | null;
  contentChangedAt?: string | null;
  editedAfterIssue?: boolean;
}

export type ReportEventAction = 'created' | 'edited' | 'downloaded' | 'transferred' | 'deleted';

/** Запись журнала действий по заключению (`GET /api/reports/:id/events`). */
export interface ReportEvent {
  id: number;
  reportId: string;
  reportNumber: string | null;
  action: ReportEventAction;
  details: Record<string, unknown> | null;
  createdAt: string;
  /** Для «изменил» — время последнего сохранения в записи. */
  updatedAt: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  ownerId: string | null;
  ownerName: string | null;
}
