/**
 * Что ещё не заполнено в заключении. Один список правил и для сервера (не даёт отметить дело готовым и выдать заключение),
 * и для экрана (список «Что осталось заполнить» с переходом на нужную вкладку) — чистый код, часть общей папки `valuation`.
 * Правила — как «заполнено» в AvtoExpert Pro: обязательные поля, повреждения, работы и фото; число аналогов, цена нового
 * автомобиля и торг — только когда модель в производстве; год снятия — только для снятой; пробег — только при исправном одометре.
 * Пустое значение — `null`, `undefined` и пустая строка; ноль — значение.
 */
import type { CaseDetails } from './valuation.details.js';
import { minAnalogs } from './valuation.mbs15.js';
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

export const VIN_RE = /^[A-HJ-NPR-Z0-9]{17}$/;
/** Техпаспорт: серия из 2–3 букв, пробел, номер из 6–7 цифр (AAF 0123456) */
export const TECH_PASSPORT_RE = /^[A-Z]{2,3} \d{6,7}$/;
export const ENGINE_NUMBER_RE = /^[A-Z0-9][A-Z0-9 *./-]{2,24}$/;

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
  if (d.odometerStatus !== ODOMETER_FAULTY) need(positive(c.mileage), 'mileage', 'Пробег', 'car');
  // Оценка
  need(filled(d.productionStatus), 'productionStatus', 'Выпускается ли модель', 'valuation');
  need(d.carClass !== null, 'carClass', 'Класс автомобиля', 'valuation');
  need(positive(d.hourlyRate), 'hourlyRate', 'Нормо-час', 'valuation');
  if (d.productionStatus === PRODUCTION_STOPPED) {
    need(filled(d.productionStopYear), 'productionStopYear', 'Год снятия с производства', 'valuation');
    // УТС считается от рыночной стоимости: без аналогов её не определить
    if (tqyEntered(d.tqy)) need(analogCount(d) >= minAnalogs(true, true), 'analogs', 'Аналоги для рыночной стоимости (нужны для УТС)', 'valuation');
  } else if (filled(d.productionStatus)) {
    need(analogCount(d) >= minAnalogs(false, d.isLocal !== false), 'analogs', `Аналоги: цена и пробег (нужно ${minAnalogs(false, d.isLocal !== false)})`, 'valuation');
    need(positive(d.factoryPrice), 'factoryPrice', 'Цена нового автомобиля', 'valuation');
    need(filled(d.bargainPct), 'bargainPct', 'Коэффициент торга', 'valuation');
  }
  // Повреждения, работы, фото
  need(d.damages.length > 0, 'damages', 'Повреждения (акт осмотра)', 'car');
  need(d.works.length > 0 || d.paint.length > 0, 'works', 'Ремонтные работы', 'works');
  need(photoCount === null || photoCount >= PHOTO_MIN, 'photos', 'Фото повреждений', 'photos');
  return out;
}

export const isComplete = (c: CaseFacts, d: CaseDetails, photoCount: number | null) => missingFields(c, d, photoCount).length === 0;
