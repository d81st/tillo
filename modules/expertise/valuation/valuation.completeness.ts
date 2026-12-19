/**
 * Что ещё не заполнено в заключении. Один список правил и для сервера (не даёт отметить дело готовым и выдать заключение),
 * и для экрана (список «Что осталось заполнить» с переходом на нужную вкладку) — чистый код, часть общей папки `valuation`.
 * Правила — как «заполнено» в AvtoExpert Pro: обязательные поля, повреждения, работы и фото; число аналогов, цена нового
 * автомобиля и торг — только когда модель в производстве; год снятия — только для снятой; пробег — только при исправном одометре.
 * Пустое значение — `null`, `undefined` и пустая строка; ноль — значение.
 */
import type { CaseDetails } from './valuation.details.js';
import { minAnalogs } from './valuation.mbs15.js';
import { ENGINE_NUMBER_RE, TECH_PASSPORT_RE, VIN_RE, ownerNameError } from './valuation.ids.js';
import { CONDITION_SCALE, MAX_PHYSICAL_WEAR_PCT, MIN_MANUAL_WEAR_PCT, type ConditionKey } from './valuation.mbs15.js';
import { ODOMETER_FAULTY, PRODUCTION_STOPPED } from './valuation.totals.js';
import { type TqyData } from './valuation.tqy.js';

export type CompletenessTab = 'car' | 'valuation' | 'works' | 'parts' | 'tqy' | 'photos';

export interface Missing {
  key: string;
  label: string;
  tab: CompletenessTab;
}

/** Поля дела, которые смотрит проверка (то, что хранится в самом деле, а не в данных заключения) */
export interface CaseFacts {
  number: string;
  receivedOn: string;
  carModel: string;
  carYear: number | null;
  plate: string;
  vin: string;
  mileage: number | null;
  ownerName: string;
  expertId: number | null;
}

/** Фото повреждений: без них заключение не согласуют */
export const PHOTO_MIN = 1;

const filled = (v: unknown) => v !== null && v !== undefined && v !== '';
const positive = (v: unknown) => filled(v) && Number(v) > 0;

/** Аналог считается заполненным, когда есть цена и пробег */
const analogCount = (d: CaseDetails) => d.analogs.filter((a) => positive(a.price) && filled(a.mileage)).length;

/** Отметил ли эксперт для УТС хотя бы одно действие */
function tqyEntered(t: TqyData | null): boolean {
  if (!t || t.excluded) return false;
  return t.elements.length > 0 || t.fullPaint || (t.paintedElements ?? 0) > 0 || t.disassembly.full || t.disassembly.front || t.disassembly.rear || t.geometry !== null;
}

/** `photoCount` — null, если хранилище файлов не подключено: фото тогда не требуем (их некуда приложить) */
export function missingFields(c: CaseFacts, d: CaseDetails, photoCount: number | null): Missing[] {
  const out: Missing[] = [];
  const need = (ok: boolean, key: string, label: string, tab: CompletenessTab) => {
    if (!ok) out.push({ key, label, tab });
  };
  // Дело
  need(filled(c.number), 'number', 'Номер дела', 'car');
  need(c.expertId !== null, 'expert', 'Эксперт (назначает офис)', 'car');
  need(filled(c.carModel), 'carModel', 'Марка и модель', 'car');
  need(c.carYear !== null, 'carYear', 'Год выпуска', 'car');
  need(filled(c.plate), 'plate', 'Госномер', 'car');
  need(filled(c.ownerName), 'ownerName', 'Владелец', 'car');
  if (filled(c.ownerName)) need(ownerNameError(c.ownerName) === null, 'ownerNameFormat', 'Владелец: фамилия и имя полностью, только буквы', 'car');
  // Автомобиль: пустое — «не заполнено», заполненное с ошибкой — «проверьте»
  need(filled(c.vin), 'vin', 'VIN', 'car');
  if (filled(c.vin)) need(VIN_RE.test(c.vin.toUpperCase()), 'vinFormat', 'VIN: 17 знаков, латиница и цифры без I, O, Q', 'car');
  need(filled(d.carColor), 'carColor', 'Цвет', 'car');
  need(filled(d.bodyType), 'bodyType', 'Тип кузова', 'car');
  need(filled(d.techPassport), 'techPassport', 'Техпаспорт', 'car');
  if (filled(d.techPassport)) need(TECH_PASSPORT_RE.test(d.techPassport.toUpperCase()), 'techPassportFormat', 'Техпаспорт: две-три буквы, пробел, номер (AAF 0123456)', 'car');
  if (filled(d.engineNumber)) need(ENGINE_NUMBER_RE.test(d.engineNumber.toUpperCase()), 'engineNumberFormat', 'Номер двигателя: латиница, цифры и знаки - . / *', 'car');
  need(filled(d.techPassportPlace), 'techPassportPlace', 'Где выдан техпаспорт', 'car');
  need(filled(d.odometerStatus), 'odometerStatus', 'Состояние одометра', 'car');
  need(filled(d.transmissionType), 'transmissionType', 'Коробка передач', 'car');
  if (d.odometerStatus !== ODOMETER_FAULTY) need(positive(c.mileage), 'mileage', 'Пробег', 'car');
  // Оценка
  need(filled(d.productionStatus), 'productionStatus', 'Выпускается ли модель', 'valuation');
  need(d.carClass !== null, 'carClass', 'Класс автомобиля', 'valuation');
  need(positive(d.hourlyRate), 'hourlyRate', 'Нормо-час', 'valuation');
  if (d.productionStatus === PRODUCTION_STOPPED) {
    need(filled(d.productionStopYear), 'productionStopYear', 'Год снятия с производства', 'valuation');
    if (filled(d.productionStopYear)) need(d.productionStopYear! >= 1950 && d.productionStopYear! <= new Date().getFullYear(), 'productionStopYearRange', `Год снятия с производства: от 1950 до ${new Date().getFullYear()}`, 'valuation');
    // УТС считается от рыночной стоимости: без аналогов её не определить
    if (tqyEntered(d.tqy)) need(analogCount(d) >= minAnalogs(true, true), 'analogs', 'Аналоги для рыночной стоимости (нужны для УТС)', 'valuation');
  } else if (filled(d.productionStatus)) {
    need(analogCount(d) >= minAnalogs(false, d.isLocal !== false), 'analogs', `Аналоги: цена и пробег (нужно ${minAnalogs(false, d.isLocal !== false)})`, 'valuation');
    need(positive(d.factoryPrice), 'factoryPrice', 'Цена нового автомобиля', 'valuation');
    need(filled(d.bargainPct), 'bargainPct', 'Коэффициент торга', 'valuation');
  }
  // Износ, выставленный экспертом вручную: нужно состояние, и износ в его границах (прил. 10, п. 68)
  if (d.manualWearPct !== null) {
    const cond = d.wearCondition && d.wearCondition in CONDITION_SCALE ? CONDITION_SCALE[d.wearCondition as ConditionKey] : null;
    need(cond !== null, 'wearCondition', 'Техническое состояние для ручного износа', 'valuation');
    if (cond) {
      const [lo, hi] = [Math.max(cond[0], MIN_MANUAL_WEAR_PCT), Math.min(cond[1], MAX_PHYSICAL_WEAR_PCT)];
      need(d.manualWearPct >= lo && d.manualWearPct <= hi, 'manualWearRange', `Износ эксперта для этого состояния — от ${lo} до ${hi}%`, 'valuation');
    }
  }
  // Повреждения, работы, запчасти, материалы, фото. Как в форме AvtoExpert Pro: хотя бы одна ремонтная работа (одной окраски
  // мало), у каждой строки — нормо-часы, цена запчасти и материала больше нуля
  need(d.damages.length > 0, 'damages', 'Повреждения (акт осмотра)', 'car');
  need(d.works.length > 0, 'works', 'Ремонтные работы (хотя бы одна)', 'works');
  need(
    d.works.every((w) => (w.hours === null ? w.price > 0 : w.hours > 0)),
    'workHours',
    'Работы: у каждой строки нужны нормо-часы больше нуля',
    'works',
  );
  need(
    d.paint.every((p) => (p.paintHours === null && p.polishHours === null ? p.paintPrice + p.polishPrice > 0 : (p.paintHours ?? 0) > 0 || (p.polishHours ?? 0) > 0)),
    'paintHours',
    'Окраска: у каждой строки нужны нормо-часы окраски или полировки',
    'works',
  );
  need(d.parts.every((p) => p.price > 0 && p.qty >= 1), 'partPrice', 'Запчасти: у каждой строки нужна цена больше нуля', 'parts');
  need(d.materials.every((m) => m.price > 0 && m.qty > 0), 'materialPrice', 'Материалы: у каждой строки нужны цена и количество больше нуля', 'parts');
  need(photoCount === null || photoCount >= PHOTO_MIN, 'photos', 'Фото повреждений', 'photos');
  return out;
}

export const isComplete = (c: CaseFacts, d: CaseDetails, photoCount: number | null) => missingFields(c, d, photoCount).length === 0;
